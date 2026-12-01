/**
 * Decides which congestion data applies to a departure time:
 *
 * - within 15 minutes of now: the live state (stored in edge_traffic), which
 *   replaces the profile estimate;
 * - otherwise: the provider's forecast for that time.
 *
 * The live state is refreshed by the scheduled job. If the job has not run (for
 * example a sleeping free-tier server), it is computed on demand from the clock.
 * Saving it happens in the background, so a request never waits for the database
 * write, which can take many seconds on a cold start.
 *
 * An admin can force a scenario (rush hour, major event, night) on live traffic
 * for a limited time.
 */
import type { CongestionMap, ForcedScenario, TrafficProvider, TrafficRoad } from './provider';
import { jitterSlot } from './time';

export const LIVE_WINDOW_MS = 15 * 60 * 1000;
/** Each forecast covers every road (about 10 MB for the default map). */
const FORECAST_CACHE_SIZE = 3;

export interface ActiveScenario {
  name: ForcedScenario;
  until: Date;
}

export interface LiveTraffic {
  congestion: CongestionMap;
  updatedAt: Date;
  /** The forced scenario this state was computed with, if any. */
  scenario?: ActiveScenario | undefined;
}

export interface LiveTrafficStore {
  /** The stored live state, if any was saved by this provider. */
  load(provider: string): Promise<LiveTraffic | undefined>;
  save(provider: string, live: LiveTraffic): Promise<void>;
}

export interface TrafficView {
  source: 'live' | 'forecast';
  congestion: CongestionMap;
  scenario?: ActiveScenario | undefined;
}

export interface TrafficServiceOptions {
  provider: TrafficProvider;
  store: LiveTrafficStore;
  /** Live data older than this is stale. */
  staleAfterMs: number;
  now?: () => Date;
  /** Called when the live state cannot be read or written; routing continues. */
  onStoreError?: (error: unknown) => void;
}

const sameScenario = (a: ActiveScenario | undefined, b: ActiveScenario | undefined) =>
  a?.name === b?.name && a?.until.getTime() === b?.until.getTime();

export class TrafficService {
  readonly #options: TrafficServiceOptions;
  readonly #now: () => Date;
  #live: LiveTraffic | undefined;
  #scenario: ActiveScenario | undefined;
  /** The stored state is read once, so a restart keeps a forced scenario. */
  #restored: Promise<LiveTraffic | undefined> | undefined;
  #computing: Promise<LiveTraffic> | undefined;
  /** Writes run one after another, in order. */
  #saving: Promise<void> = Promise.resolve();
  /** Forecasts for recent time slots, oldest first. */
  readonly #forecasts = new Map<number, Promise<CongestionMap>>();

  constructor(options: TrafficServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => new Date());
  }

  async trafficAt(departure: Date, roads: readonly TrafficRoad[]): Promise<TrafficView> {
    if (Math.abs(departure.getTime() - this.#now().getTime()) <= LIVE_WINDOW_MS) {
      const live = await this.#currentLive(roads);
      return { source: 'live', congestion: live.congestion, scenario: live.scenario };
    }
    return { source: 'forecast', congestion: await this.#forecast(departure, roads) };
  }

  /** The scheduled update: recompute the live state and wait until it is stored. */
  async tick(roads: readonly TrafficRoad[]): Promise<LiveTraffic> {
    await this.#restore();
    const live = await (this.#computing ?? this.#compute(roads));
    await this.flush();
    return live;
  }

  /** Resolves when every pending write has finished. */
  flush(): Promise<void> {
    return this.#saving;
  }

  async activeScenario(): Promise<ActiveScenario | undefined> {
    await this.#restore();
    return this.#scenario && this.#scenario.until > this.#now() ? this.#scenario : undefined;
  }

  /** Forces a scenario until a time, or returns to normal. Recomputes at once. */
  async setScenario(
    scenario: ActiveScenario | undefined,
    roads: readonly TrafficRoad[],
  ): Promise<LiveTraffic> {
    await this.#restore();
    this.#scenario = scenario;
    // A computation already running used the old scenario, so compute again after it.
    await this.#computing?.catch(() => undefined);
    const live = await this.#compute(roads);
    await this.flush();
    return live;
  }

  #restore(): Promise<LiveTraffic | undefined> {
    this.#restored ??= this.#options.store.load(this.#options.provider.name).then(
      (stored) => {
        if (stored?.scenario && stored.scenario.until > this.#now()) {
          this.#scenario = stored.scenario;
        }
        return stored;
      },
      (error: unknown) => {
        this.#options.onStoreError?.(error);
        return undefined;
      },
    );
    return this.#restored;
  }

  /** Computes the live state and queues it for saving. */
  #compute(roads: readonly TrafficRoad[]): Promise<LiveTraffic> {
    const run = (async () => {
      const updatedAt = this.#now();
      const scenario =
        this.#scenario && this.#scenario.until > updatedAt ? this.#scenario : undefined;
      const congestion = await this.#options.provider.getCongestion(
        updatedAt,
        roads,
        scenario?.name,
      );
      const live: LiveTraffic = { congestion, updatedAt, ...(scenario ? { scenario } : {}) };
      this.#live = live;
      this.#saving = this.#saving
        .then(() => this.#options.store.save(this.#options.provider.name, live))
        .catch((error: unknown) => {
          this.#options.onStoreError?.(error);
        });
      return live;
    })();
    this.#computing = run;
    const clear = () => {
      if (this.#computing === run) this.#computing = undefined;
    };
    run.then(clear, clear);
    return run;
  }

  async #currentLive(roads: readonly TrafficRoad[]): Promise<LiveTraffic> {
    const stored = await this.#restore();
    const scenario = await this.activeScenario();
    if (this.#live && this.#isFresh(this.#live, scenario)) return this.#live;
    // After a restart the database may already hold a fresh state.
    if (!this.#live && stored && this.#isFresh(stored, scenario)) {
      this.#live = stored;
      return stored;
    }
    return this.#computing ?? this.#compute(roads);
  }

  #isFresh(live: LiveTraffic, scenario: ActiveScenario | undefined): boolean {
    // A timestamp far in the future (clocks out of step) is not trusted either.
    return (
      Math.abs(this.#now().getTime() - live.updatedAt.getTime()) <= this.#options.staleAfterMs &&
      sameScenario(live.scenario, scenario)
    );
  }

  #forecast(departure: Date, roads: readonly TrafficRoad[]): Promise<CongestionMap> {
    const slot = jitterSlot(departure);
    const cached = this.#forecasts.get(slot);
    if (cached) return cached;

    const forecast = this.#options.provider.getCongestion(departure, roads);
    this.#forecasts.set(slot, forecast);
    forecast.catch(() => this.#forecasts.delete(slot));
    for (const oldest of this.#forecasts.keys()) {
      if (this.#forecasts.size <= FORECAST_CACHE_SIZE) break;
      this.#forecasts.delete(oldest);
    }
    return forecast;
  }
}
