import { astar, ucs } from '@trf/routing-core';
import type { TrafficEdge } from '@trf/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { api, ApiRequestError, errorMessage, request } from './api';
import { createDemoGrid } from './demo-grid';
import {
  formatClock,
  formatCost,
  formatDistance,
  formatDuration,
  formatRuntime,
  karachiToIso,
  toKarachiLocal,
} from './format';
import {
  defaultSpeed,
  MAX_SPEED,
  MIN_SPEED,
  Playback,
  sliderFromSpeed,
  speedFromSlider,
  type Scheduler,
} from './playback';
import { distanceToLineM, mergeDirections, nearestRoad } from './roads';
import { DEFAULT_TRIP, parseTrip, safeNextPath, tripToQuery } from './trip';

describe('formatting', () => {
  it.each([
    [42, '42 s'],
    [60, '1 min'],
    [1134, '19 min'],
    [3600, '1 h'],
    [5580, '1 h 33 min'],
  ])('formats %i seconds', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  it.each([
    [950, '950 m'],
    [16_803, '16.8 km'],
    [431_214, '431 km'],
  ])('formats %i metres', (metres, text) => {
    expect(formatDistance(metres)).toBe(text);
  });

  it('formats cost in the unit of the mode, and runtimes', () => {
    expect(formatCost(600, 'fastest')).toBe('10 min');
    expect(formatCost(600, 'shortest')).toBe('600 m');
    expect(formatRuntime(1.44)).toBe('1.4 ms');
    expect(formatRuntime(1234.4)).toBe('1,234 ms');
  });

  it('shows and reads Karachi time, whatever the machine’s time zone', () => {
    expect(formatClock('2026-12-02T03:30:00Z')).toBe('08:30');
    expect(karachiToIso('2026-12-02T08:30')).toBe('2026-12-02T08:30:00+05:00');
    expect(toKarachiLocal(new Date('2026-12-01T21:30:00Z'))).toBe('2026-12-02T02:30');
  });
});

describe('trip links', () => {
  const parse = (text: string) => parseTrip(new URLSearchParams(text));

  it('survives a round trip', () => {
    const trip = {
      from: { lat: 24.8138, lng: 67.03 },
      to: { lat: 24.918, lng: 67.0971 },
      algorithm: 'greedy',
      mode: 'shortest',
      departure: '2026-12-02T08:30',
    } as const;
    expect(parse(tripToQuery(trip, { run: 'compare' }))).toEqual(trip);
  });

  it.each([
    'from=,&to=1',
    'from=abc,67&to=24,200',
    'from=24&alg=dijkstra&mode=scenic&at=tomorrow',
    '',
  ])('ignores invalid values in "%s"', (text) => {
    expect(parse(text)).toEqual({ ...DEFAULT_TRIP, from: undefined, to: undefined });
  });

  it.each([
    ['/map?from=1,2', '/map?from=1,2'],
    ['/saved', '/saved'],
    [null, '/map'],
    ['https://evil.example', '/map'],
    ['//evil.example', '/map'],
    ['/\\evil.example', '/map'],
    ['javascript:alert(1)', '/map'],
  ])('only redirects within the site: %s', (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });
});

const edge = (
  edgeId: number,
  geometry: [number, number][],
  extra: Partial<TrafficEdge> = {},
): TrafficEdge => ({
  edgeId,
  roadType: 'primary',
  name: 'Road',
  oneWay: false,
  level: 'free',
  multiplier: 1,
  closed: false,
  incidentMultiplier: 1,
  geometry,
  ...extra,
});

describe('road geometry', () => {
  const line: [number, number][] = [
    [24.85, 67],
    [24.85, 67.01],
  ];

  it('measures the distance to the closest point of a line', () => {
    expect(distanceToLineM({ lat: 24.851, lng: 67.005 }, line)).toBeCloseTo(111, 0);
    expect(distanceToLineM({ lat: 24.85, lng: 67.005 }, line)).toBeCloseTo(0, 5);
    // Beyond the end, the distance is to the end point.
    expect(distanceToLineM({ lat: 24.85, lng: 67.011 }, line)).toBeCloseTo(101, 0);
    expect(distanceToLineM({ lat: 24.851, lng: 67 }, [[24.85, 67]])).toBeCloseTo(111, 0);
  });

  it('picks the nearest road within reach', () => {
    const far = edge(1, [
      [24.852, 67],
      [24.852, 67.01],
    ]);
    const near = edge(7, line);
    const click = { lat: 24.8502, lng: 67.005 };
    expect(nearestRoad(click, [far, near], 60)?.edgeId).toBe(7);
    expect(nearestRoad(click, [far], 60)).toBeUndefined();
    // Two directions of one road are equally near: the lower id wins.
    const reverse = edge(3, line.toReversed());
    expect(nearestRoad(click, [near, reverse], 60)?.edgeId).toBe(3);
  });

  it('draws two directions once, showing the worse of the two', () => {
    const drawn = mergeDirections([
      edge(1, line, { level: 'light' }),
      edge(2, line.toReversed(), { level: 'heavy', closed: true }),
      edge(
        3,
        [
          [24.9, 67],
          [24.9, 67.01],
        ],
        { incidentMultiplier: 2, name: null },
      ),
    ]);
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toMatchObject({ level: 'heavy', closed: true, slowed: false });
    expect(drawn[1]).toMatchObject({ slowed: true, label: 'Unnamed road' });
  });
});

describe('Playback', () => {
  function manualClock() {
    let pending: ((time: number) => void) | undefined;
    const schedule: Scheduler = (callback) => {
      pending = callback;
      return () => {
        pending = undefined;
      };
    };
    return {
      schedule,
      frame: (time: number) => {
        const callback = pending;
        pending = undefined;
        callback?.(time);
      },
      get waiting() {
        return pending !== undefined;
      },
    };
  }

  it('advances at the chosen speed and stops at the end', () => {
    const clock = manualClock();
    const playback = new Playback(250, clock.schedule);
    const listener = vi.fn();
    playback.subscribe(listener);
    playback.setSpeed(1000);
    playback.play();
    clock.frame(0);
    clock.frame(100);
    expect(playback.getState()).toMatchObject({ shown: 100, playing: true });
    clock.frame(200);
    clock.frame(300);
    expect(playback.getState()).toMatchObject({ shown: 250, playing: false });
    expect(clock.waiting).toBe(false);
    expect(listener).toHaveBeenCalled();
    playback.play();
    expect(playback.getState()).toMatchObject({ shown: 0, playing: true });
  });

  it('keeps advancing at slow speeds, and never jumps after a stalled tab', () => {
    const clock = manualClock();
    const playback = new Playback(1000, clock.schedule);
    playback.setSpeed(20);
    playback.play();
    for (let time = 0; time <= 1000; time += 16) clock.frame(time);
    expect(playback.getState().shown).toBeGreaterThanOrEqual(18);
    expect(playback.getState().shown).toBeLessThanOrEqual(20);
    const before = playback.getState().shown;
    clock.frame(60_000);
    expect(playback.getState().shown - before).toBeLessThanOrEqual(3);
  });

  it('pauses, seeks within range, and clamps the speed', () => {
    const clock = manualClock();
    const playback = new Playback(10, clock.schedule);
    playback.play();
    playback.pause();
    expect(clock.waiting).toBe(false);
    playback.seek(99);
    expect(playback.getState().shown).toBe(10);
    playback.seek(-5);
    expect(playback.getState().shown).toBe(0);
    playback.setSpeed(1);
    expect(playback.getState().speed).toBe(MIN_SPEED);
    playback.dispose();
  });

  it('does nothing without nodes', () => {
    const playback = new Playback(0, manualClock().schedule);
    playback.play();
    expect(playback.getState().playing).toBe(false);
  });

  it('has a logarithmic speed slider and an eight-second default', () => {
    expect(speedFromSlider(0)).toBe(MIN_SPEED);
    expect(speedFromSlider(100)).toBe(MAX_SPEED);
    expect(sliderFromSpeed(speedFromSlider(50))).toBe(50);
    expect(defaultSpeed(32_000)).toBe(4000);
    expect(defaultSpeed(10)).toBe(MIN_SPEED);
  });
});

describe('landing-page demo grid', () => {
  it('shows a real contrast: A* is optimal and expands far fewer nodes than UCS', () => {
    const { graph, startId, goalId } = createDemoGrid();
    const blind = ucs(graph, startId, goalId, { mode: 'shortest' });
    const informed = astar(graph, startId, goalId, { mode: 'shortest' });
    expect(informed.found).toBe(true);
    expect(informed.cost).toBeCloseTo(blind.cost, 6);
    expect(informed.nodesExpanded).toBeLessThan(blind.nodesExpanded / 2);
  });
});

describe('API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const respond = (body: unknown, status = 200) => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
  };

  it('calls the same origin and validates the response', async () => {
    const fetcher = respond({ places: [] });
    await expect(api.searchStreets('a b')).resolves.toEqual({ places: [] });
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/v1/search/streets?q=a+b');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ credentials: 'same-origin' });
  });

  it('turns the standard error shape into a typed error', async () => {
    respond({ error: { code: 'NO_NEARBY_ROAD', message: 'No road nearby' } }, 422);
    const failure = await api.nearest({ lat: 1, lng: 2 }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiRequestError);
    expect(failure).toMatchObject({ status: 422, code: 'NO_NEARBY_ROAD' });
    expect(errorMessage(failure)).toBe('No road nearby');
  });

  it('rejects data that does not match the schema, and non-JSON errors', async () => {
    respond({ wrong: true });
    await expect(request('/x', z.object({ ok: z.boolean() }))).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
    });
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>', { status: 502 })));
    await expect(api.bounds()).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' });
  });

  it('explains network failures', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    await expect(api.logout()).rejects.toMatchObject({ code: 'NETWORK' });
    expect(errorMessage(new Error('boom'))).toBe('Something went wrong. Try again.');
  });
});
