/**
 * Briefly remembers search results, so a repeated identical query does not run
 * the searches again. "Identical" means the same road graph, the same traffic
 * data, the same incidents in force, the same two nodes, mode and algorithms.
 * A traffic update, a new closure or a graph reload therefore misses the cache
 * without anything having to clear it.
 */

export interface CacheKeyParts {
  /** Objects whose identity matters: the graph snapshot and the congestion map. */
  objects: readonly object[];
  values: readonly (string | number)[];
}

export class ResultCache<T> {
  readonly #ttlMs: number;
  readonly #maxEntries: number;
  readonly #now: () => number;
  /** Least recently used first. */
  readonly #entries = new Map<string, { value: T; expiresAt: number }>();
  readonly #ids = new WeakMap<object, number>();
  #nextId = 1;

  constructor(options: { ttlMs: number; maxEntries: number; now?: () => number }) {
    this.#ttlMs = options.ttlMs;
    this.#maxEntries = options.maxEntries;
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
    this.#entries.delete(key);
    if (entry.expiresAt <= this.#now()) return undefined;
    this.#entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.#ttlMs <= 0 || this.#maxEntries <= 0) return;
    this.#entries.delete(key);
    this.#entries.set(key, { value, expiresAt: this.#now() + this.#ttlMs });
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#maxEntries) break;
      this.#entries.delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}
