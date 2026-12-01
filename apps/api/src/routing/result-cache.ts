/**
 * Briefly remembers search results, so a repeated identical query does not run
 * the searches again. "Identical" means the same road graph, the same traffic
 * data, the same incidents in force, the same two nodes, mode and algorithms.
 * A traffic update, a new closure or a graph reload therefore misses the cache
 * without anything having to clear it.
 *
 * One cached comparison can hold hundreds of thousands of node ids, so the cache
 * is bounded by the total size of what it holds, not only by the entry count.
 */

export interface CacheKeyParts {
  /** Objects whose identity matters: the graph snapshot and the congestion map. */
  objects: readonly object[];
  values: readonly (string | number)[];
}

export class ResultCache<T> {
  readonly #ttlMs: number;
  readonly #maxEntries: number;
  readonly #maxWeight: number;
  readonly #weigh: (value: T) => number;
  readonly #now: () => number;
  /** Least recently used first. */
  readonly #entries = new Map<string, { value: T; expiresAt: number; weight: number }>();
  #weight = 0;
  readonly #ids = new WeakMap<object, number>();
  #nextId = 1;

  constructor(options: {
    ttlMs: number;
    maxEntries: number;
    /** The most the entries may weigh together, as measured by `weigh`. */
    maxWeight?: number;
    weigh?: (value: T) => number;
    now?: () => number;
  }) {
    this.#ttlMs = options.ttlMs;
    this.#maxEntries = options.maxEntries;
    this.#maxWeight = options.maxWeight ?? Number.POSITIVE_INFINITY;
    this.#weigh = options.weigh ?? (() => 0);
    this.#now = options.now ?? Date.now;
  }

  key({ objects, values }: CacheKeyParts): string {
    const ids = objects.map((object) => {
      let id = this.#ids.get(object);
      if (id === undefined) {
        id = this.#nextId++;
        this.#ids.set(object, id);
      }
      return id;
    });
    return JSON.stringify([ids, values]);
  }

  get(key: string): T | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.#now()) {
      this.#delete(key);
      return undefined;
    }
    // Move to the most recently used end.
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    const weight = this.#weigh(value);
    // A value bigger than the whole cache is not worth emptying it for.
    if (this.#ttlMs <= 0 || this.#maxEntries <= 0 || weight > this.#maxWeight) return;
    this.#delete(key);
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#ttlMs, weight });
    this.#weight += weight;
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#maxEntries && this.#weight <= this.#maxWeight) break;
      this.#delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }

  get weight(): number {
    return this.#weight;
  }

  #delete(key: string): void {
    this.#weight -= this.#entries.get(key)?.weight ?? 0;
    this.#entries.delete(key);
  }
}
