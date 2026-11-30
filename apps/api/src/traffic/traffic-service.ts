/**
 * Decides which congestion data applies to a departure time:
 *
 * - within 15 minutes of now: the live state (stored in edge_traffic), which
 *   replaces the profile estimate;
 * - otherwise: the provider's forecast for that time.
 *
 * The live state is refreshed by the scheduled job. If the job has not run (for
 * example a sleeping free-tier server), it is recomputed on demand.
 */
import type { CongestionMap, TrafficProvider, TrafficRoad } from './provider';
import { jitterSlot } from './time';

export const LIVE_WINDOW_MS = 15 * 60 * 1000;
const FORECAST_CACHE_SIZE = 8;

export interface LiveTraffic {
  congestion: CongestionMap;
  updatedAt: Date;
}

export interface LiveTrafficStore {
  /** The stored live state, if any was saved by this provider. */
  load(provider: string): Promise<LiveTraffic | undefined>;
  save(provider: string, live: LiveTraffic): Promise<void>;
}

export interface TrafficView {
  source: 'live' | 'forecast';
  congestion: CongestionMap;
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

export class TrafficService {
  readonly #options: TrafficServiceOptions;
  readonly #now: () => Date;
  #live: LiveTraffic | undefined;
  #ticking: Promise<LiveTraffic> | undefined;
  /** Forecasts for recent time slots, oldest first. */
  readonly #forecasts = new Map<number, Promise<CongestionMap>>();

  constructor(options: TrafficServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => new Date());
  }

  async trafficAt(departure: Date, roads: readonly TrafficRoad[]): Promise<TrafficView> {
    if (Math.abs(departure.getTime() - this.#now().getTime()) <= LIVE_WINDOW_MS) {
      return { source: 'live', congestion: (await this.#currentLive(roads)).congestion };
    }
    return { source: 'forecast', congestion: await this.#forecast(departure, roads) };
  }

  /** Recomputes the live state and stores it. Concurrent calls share one run. */
  tick(roads: readonly TrafficRoad[]): Promise<LiveTraffic> {
    if (this.#ticking) return this.#ticking;
    const run = this.#computeLive(roads);
    this.#ticking = run;
    const clear = () => {
      this.#ticking = undefined;
    };
    run.then(clear, clear);
    return run;
  }

  async #computeLive(roads: readonly TrafficRoad[]): Promise<LiveTraffic> {
    const updatedAt = this.#now();
    const congestion = await this.#options.provider.getCongestion(updatedAt, roads);
    const live = { congestion, updatedAt };
    this.#live = live;
    try {
      await this.#options.store.save(this.#options.provider.name, live);
    } catch (error) {
      this.#options.onStoreError?.(error);
    }
    return live;
  }

  async #currentLive(roads: readonly TrafficRoad[]): Promise<LiveTraffic> {
    if (this.#live && this.#isFresh(this.#live)) return this.#live;
    // After a restart the database may already hold a fresh state.
    try {
      const stored = await this.#options.store.load(this.#options.provider.name);
      if (stored && this.#isFresh(stored)) {
        this.#live = stored;
        return stored;
      }
    } catch (error) {
      this.#options.onStoreError?.(error);
    }
    return this.tick(roads);
  }

  #isFresh({ updatedAt }: LiveTraffic): boolean {
    // A timestamp far in the future (clocks out of step) is not trusted either.
    return Math.abs(this.#now().getTime() - updatedAt.getTime()) <= this.#options.staleAfterMs;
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
