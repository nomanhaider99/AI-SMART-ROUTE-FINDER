/** The simulator, the live/forecast rules and the scheduled job. */
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { buildSnapshot, twinOf } from '../graph/graph-store';
import { IncidentService } from '../incidents/incident-service';
import { memoryIncidentRepository, memoryTrafficStore } from '../testing/fakes';
import { cityGraph, lineGraph } from '../testing/fixtures';
import { karachi, seededProfiles } from '../testing/test-app';
import type { CongestionMap, TrafficProvider, TrafficRoad } from './provider';
import {
  CITY_CENTRE,
  EVENT_VENUE,
  eventDelay,
  createSimulatedTrafficProvider,
  hotspotFactor,
  seededRandom,
} from './simulated-provider';
import { hourInKarachi } from './time';
import { createTrafficJob } from './traffic-job';
import { TrafficService } from './traffic-service';

/** Many roads of several types, spread from the city centre outwards. */
const roads: TrafficRoad[] = Array.from({ length: 4000 }, (_, i) => ({
  id: i + 1,
  roadType: (['primary', 'secondary', 'tertiary', 'residential'] as const)[i % 4] ?? 'primary',
  midpoint: { lat: CITY_CENTRE.lat + (i % 100) * 0.001, lng: CITY_CENTRE.lng },
}));

const simulator = (seed = 1) =>
  createSimulatedTrafficProvider({
    loadProfiles: () => Promise.resolve(seededProfiles()),
    seed,
  });

describe('hourInKarachi', () => {
  it('converts from UTC and wraps at midnight', () => {
    expect(hourInKarachi(new Date('2026-12-01T03:30:00Z'))).toBe(8);
    expect(hourInKarachi(new Date('2026-12-01T19:00:00Z'))).toBe(0);
    expect(hourInKarachi(new Date('2026-06-01T18:59:00Z'))).toBe(23);
  });
});

describe('simulated traffic', () => {
  it('is repeatable for the same time and seed', async () => {
    const time = karachi('02T08:30');
    await expect(simulator().getCongestion(time, roads)).resolves.toEqual(
      await simulator().getCongestion(time, roads),
    );
  });

  it('varies with the seed and between 15-minute slots', async () => {
    const base = await simulator().getCongestion(karachi('02T08:00'), roads);
    expect(await simulator(2).getCongestion(karachi('02T08:00'), roads)).not.toEqual(base);
    expect(await simulator().getCongestion(karachi('02T08:20'), roads)).not.toEqual(base);
    expect(await simulator().getCongestion(karachi('02T08:14'), roads)).toEqual(base);
  });

  it('is far busier at rush hour than at night', async () => {
    const night = await simulator().getCongestion(karachi('02T03:00'), roads);
    const rush = await simulator().getCongestion(karachi('02T08:30'), roads);
    // At night only the occasional surge remains (about 2% of roads).
    expect(night.size).toBeLessThan(roads.length * 0.05);
    expect(rush.size).toBeGreaterThan(roads.length * 0.9);
  });

  it('lists only congested roads, so no multiplier can be below 1', async () => {
    const levels = new Set<string>(
      (await simulator().getCongestion(karachi('02T18:30'), roads)).values(),
    );
    expect(levels.has('free')).toBe(false);
  });

  it('congests major roads near the centre more than the same roads far away', () => {
    const road = (lat: number, roadType: TrafficRoad['roadType']): TrafficRoad => ({
      id: 1,
      roadType,
      midpoint: { lat, lng: CITY_CENTRE.lng },
    });
    expect(hotspotFactor(road(CITY_CENTRE.lat, 'primary'))).toBeCloseTo(1.6, 9);
    expect(hotspotFactor(road(CITY_CENTRE.lat + 0.02, 'primary'))).toBeGreaterThan(1);
    expect(hotspotFactor(road(CITY_CENTRE.lat + 0.02, 'primary'))).toBeLessThan(1.6);
    expect(hotspotFactor(road(CITY_CENTRE.lat + 0.1, 'primary'))).toBe(1);
    expect(hotspotFactor(road(CITY_CENTRE.lat, 'residential'))).toBe(1);
  });

  it('draws evenly spread repeatable numbers', () => {
    const values = Array.from({ length: 10_000 }, (_, i) => seededRandom(1, i, 7));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
    expect(seededRandom(1, 2, 3)).toBe(seededRandom(1, 2, 3));
  });

  it('says what to do when profiles were never seeded', async () => {
    const empty = createSimulatedTrafficProvider({
      loadProfiles: () => Promise.resolve(new Map()),
      seed: 1,
    });
    await expect(empty.getCongestion(new Date(), roads)).rejects.toThrow(/npm run seed/);
  });
});

describe('TrafficService', () => {
  const MINUTE = 60_000;

  function setUp() {
    const clock = { time: karachi('01T12:00') };
    let version = 0;
    const getCongestion = vi.fn<TrafficProvider['getCongestion']>((): Promise<CongestionMap> => {
      version++;
      return Promise.resolve(new Map([[version, 'heavy' as const]]));
    });
    const provider: TrafficProvider = { name: 'fake', getCongestion };
    const store = memoryTrafficStore();
    const onStoreError = vi.fn();
    const create = () =>
      new TrafficService({
        provider,
        store,
        staleAfterMs: 10 * MINUTE,
        now: () => clock.time,
        onStoreError,
      });
    const after = (minutes: number) => new Date(clock.time.getTime() + minutes * MINUTE);
    return { clock, getCongestion, store, onStoreError, create, service: create(), after };
  }

  it('uses live data within 15 minutes of now, in either direction', async () => {
    const { service, after } = setUp();
    for (const minutes of [-15, 0, 15]) {
      await expect(service.trafficAt(after(minutes), [])).resolves.toMatchObject({
        source: 'live',
      });
    }
    for (const minutes of [-16, 16, 24 * 60]) {
      await expect(service.trafficAt(after(minutes), [])).resolves.toMatchObject({
        source: 'forecast',
      });
    }
  });

  it('stored live traffic replaces the estimate', async () => {
    const { service, store, getCongestion, clock } = setUp();
    store.stored = {
      provider: 'fake',
      updatedAt: clock.time,
      congestion: new Map([[42, 'standstill']]),
    };
    const view = await service.trafficAt(clock.time, []);
    expect([...view.congestion]).toEqual([[42, 'standstill']]);
    expect(getCongestion).not.toHaveBeenCalled();
  });

  it('recomputes on demand when the scheduled job has not run (sleeping server)', async () => {
    const { service, store, getCongestion, clock, after } = setUp();
    store.stored = { provider: 'fake', updatedAt: after(-11), congestion: new Map() };
    await service.trafficAt(clock.time, []);
    expect(getCongestion).toHaveBeenCalledTimes(1);
    await service.flush();
    expect(store.stored.updatedAt).toEqual(clock.time);

    clock.time = after(10);
    await service.trafficAt(clock.time, []);
    expect(getCongestion).toHaveBeenCalledTimes(1);
    clock.time = after(1);
    await service.trafficAt(clock.time, []);
    expect(getCongestion).toHaveBeenCalledTimes(2);
  });

  it('does not trust a stored timestamp far in the future', async () => {
    const { service, store, getCongestion, clock, after } = setUp();
    store.stored = { provider: 'fake', updatedAt: after(60), congestion: new Map() };
    await service.trafficAt(clock.time, []);
    expect(getCongestion).toHaveBeenCalledTimes(1);
  });

  it('ignores stored data from another provider', async () => {
    const { service, store, getCongestion, clock } = setUp();
    store.stored = { provider: 'other', updatedAt: clock.time, congestion: new Map() };
    await service.trafficAt(clock.time, []);
    expect(getCongestion).toHaveBeenCalledTimes(1);
  });

  it('does not make a request wait for a slow database write (cold start)', async () => {
    const { service, store, clock } = setUp();
    let finishWrite: () => void = () => undefined;
    store.save = () =>
      new Promise<void>((resolve) => {
        finishWrite = resolve;
      });
    await expect(service.trafficAt(clock.time, [])).resolves.toMatchObject({ source: 'live' });
    let stored = false;
    void service.flush().then(() => {
      stored = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(stored).toBe(false);
    finishWrite();
    await service.flush();
  });

  it('applies a new scenario even while another computation is running', async () => {
    const { service, getCongestion, clock } = setUp();
    const running = service.tick([]);
    const until = new Date(clock.time.getTime() + 60_000);
    const forced = service.setScenario({ name: 'night', until }, []);
    await running;
    await expect(forced).resolves.toMatchObject({ scenario: { name: 'night' } });
    expect(getCongestion.mock.calls.at(-1)).toEqual([clock.time, [], 'night']);
    await expect(service.trafficAt(clock.time, [])).resolves.toMatchObject({
      scenario: { name: 'night' },
    });
  });

  it('shares one computation between concurrent requests', async () => {
    const { service, getCongestion } = setUp();
    await Promise.all([service.tick([]), service.tick([])]);
    expect(getCongestion).toHaveBeenCalledTimes(1);
    await service.tick([]);
    expect(getCongestion).toHaveBeenCalledTimes(2);
  });

  it('keeps routing when the database cannot be read or written', async () => {
    const { service, store, onStoreError, clock } = setUp();
    store.load = () => Promise.reject(new Error('read failed'));
    store.save = () => Promise.reject(new Error('write failed'));
    await expect(service.trafficAt(clock.time, [])).resolves.toMatchObject({ source: 'live' });
    await service.flush();
    expect(onStoreError).toHaveBeenCalledTimes(2);
  });

  it('caches forecasts per 15-minute slot, keeping only recent ones', async () => {
    const { service, getCongestion, after } = setUp();
    const first = await service.trafficAt(after(60), []);
    expect((await service.trafficAt(after(61), [])).congestion).toBe(first.congestion);
    expect(getCongestion).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= 8; i++) await service.trafficAt(after(60 + i * 15), []);
    await service.trafficAt(after(60), []);
    expect(getCongestion).toHaveBeenCalledTimes(10);
  });

  it('does not cache a failed forecast', async () => {
    const { service, getCongestion, after } = setUp();
    getCongestion.mockRejectedValueOnce(new Error('provider down'));
    await expect(service.trafficAt(after(60), [])).rejects.toThrow('provider down');
    await expect(service.trafficAt(after(60), [])).resolves.toBeDefined();
  });
});

describe('IncidentService', () => {
  it('never ignores a new incident after a failed reload', async () => {
    const repository = memoryIncidentRepository();
    const service = new IncidentService(repository);
    await expect(service.current()).resolves.toEqual([]);

    const failing = vi.spyOn(repository, 'listCurrent').mockRejectedValue(new Error('db down'));
    const report = service.report({
      edgeId: 1,
      type: 'closure',
      bothDirections: true,
      reportedBy: 1,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 3_600_000),
    });
    await expect(report).rejects.toThrow('db down');
    // The stale empty list must not be served.
    await expect(service.current()).rejects.toThrow('db down');
    failing.mockRestore();
    await expect(service.current()).resolves.toHaveLength(1);
  });

  it('loads once and reuses the cache', async () => {
    const repository = memoryIncidentRepository();
    const list = vi.spyOn(repository, 'listCurrent');
    const service = new IncidentService(repository);
    await Promise.all([service.current(), service.current()]);
    await service.inForceAt(new Date());
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('scenarios in the simulator', () => {
  const time = karachi('01T13:00');

  it('rush hour and night use their own hour of the day', async () => {
    const rush = await simulator().getCongestion(time, roads, 'rush_hour');
    const night = await simulator().getCongestion(time, roads, 'night');
    expect(rush.size).toBeGreaterThan(roads.length * 0.9);
    expect(night.size).toBeLessThan(roads.length * 0.05);
  });

  it('a major event jams the roads around the venue most', async () => {
    const place = (id: number, midpoint: typeof EVENT_VENUE): TrafficRoad => ({
      id,
      roadType: 'residential',
      midpoint,
    });
    const nearVenue = place(1, EVENT_VENUE);
    const farAway = place(2, { lat: 24.8, lng: 66.99 });
    expect(eventDelay(nearVenue)).toBeCloseTo(2.5, 9);
    expect(eventDelay(farAway)).toBe(0);
    expect(eventDelay({ ...farAway, roadType: 'primary' })).toBeCloseTo(0.3, 9);

    const night = karachi('02T03:00');
    const congestion = await simulator().getCongestion(night, [nearVenue, farAway], 'major_event');
    expect(['heavy', 'standstill']).toContain(congestion.get(1));
  });
});

describe('createTrafficJob', () => {
  const graphStore = { get: () => Promise.resolve(buildSnapshot(cityGraph())) };
  const logger = pino({ level: 'silent' });

  it('expires incidents and updates traffic', async () => {
    const expire = vi.fn(() => Promise.resolve(2));
    const tick = vi.fn(() => Promise.resolve({ congestion: new Map(), updatedAt: new Date() }));
    await createTrafficJob({
      graphStore,
      incidentService: { expire },
      trafficService: { tick },
      logger,
    })();
    expect(expire).toHaveBeenCalledOnce();
    expect(tick).toHaveBeenCalledOnce();
  });

  it('removes old traces, and a failure there is only logged', async () => {
    const pruneTraces = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(3)
      .mockRejectedValue(new Error('db down'));
    const job = createTrafficJob({
      graphStore,
      incidentService: { expire: () => Promise.resolve(0) },
      trafficService: {
        tick: () => Promise.resolve({ congestion: new Map(), updatedAt: new Date() }),
      },
      logger,
      pruneTraces,
    });
    await job();
    await expect(job()).resolves.toBeUndefined();
    expect(pruneTraces).toHaveBeenCalledTimes(2);
  });

  it('never throws, and one failed step does not stop the other', async () => {
    const tick = vi.fn(() => Promise.reject(new Error('no profiles')));
    const job = createTrafficJob({
      graphStore,
      incidentService: { expire: () => Promise.reject(new Error('db down')) },
      trafficService: { tick },
      logger,
    });
    await expect(job()).resolves.toBeUndefined();
    expect(tick).toHaveBeenCalledOnce();
  });
});

describe('twinOf', () => {
  const snapshot = buildSnapshot(lineGraph());

  it('finds the opposite direction of a two-way road', () => {
    expect(twinOf(snapshot, 1)).toBe(2);
    expect(twinOf(snapshot, 2)).toBe(1);
  });

  it('has none for one-way or unknown roads', () => {
    expect(twinOf(snapshot, 5)).toBeUndefined();
    expect(twinOf(snapshot, 99)).toBeUndefined();
  });

  it('does not pair two different roads between the same junctions', () => {
    const data = lineGraph();
    const reverse = data.edges.find((edge) => edge.id === 2);
    if (!reverse) throw new Error('fixture changed');
    // The way back now bends through another point.
    const [from, to] = reverse.geometry;
    if (!from || !to) throw new Error('fixture changed');
    const bent = {
      ...reverse,
      geometry: [from, [24.851, 67.005] as [number, number], to],
      lengthM: reverse.lengthM * 1.2,
    };
    const edges = data.edges.map((edge) => (edge.id === 2 ? bent : edge));
    expect(twinOf(buildSnapshot({ ...data, edges }), 1)).toBeUndefined();
  });
});
