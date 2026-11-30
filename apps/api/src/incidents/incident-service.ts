/**
 * Keeps current incidents in memory so that routing never queries the database
 * per search. The cache is reloaded after every change and on each traffic tick.
 */
import type { Incident, IncidentRepository, NewIncident } from './incident-repository';

export class IncidentService {
  readonly #repository: IncidentRepository;
  readonly #now: () => Date;
  #cache: Promise<Incident[]> | undefined;

  constructor(repository: IncidentRepository, now: () => Date = () => new Date()) {
    this.#repository = repository;
    this.#now = now;
  }

  /** Incidents that are active and have not ended (some may start later). */
  async current(): Promise<Incident[]> {
    const now = this.#now();
    // Expiry is checked on every read, so it never waits for the scheduled job.
    return (await this.#load()).filter((incident) => incident.endsAt > now);
  }

  /** Incidents in force at `time`: started, not yet ended. */
  async inForceAt(time: Date): Promise<Incident[]> {
    return (await this.current()).filter(
      (incident) => incident.startsAt <= time && time < incident.endsAt,
    );
  }

  findById(id: number): Promise<Incident | undefined> {
    return this.#repository.findById(id);
  }

  async report(incident: NewIncident): Promise<Incident> {
    const created = await this.#repository.create(incident);
    await this.refresh();
    return created;
  }

  async resolve(id: number): Promise<void> {
    await this.#repository.deactivate(id);
    await this.refresh();
  }

  /** Marks ended incidents inactive in the database, then reloads the cache. */
  async expire(): Promise<number> {
    const expired = await this.#repository.deactivateExpired(this.#now());
    await this.refresh();
    return expired;
  }

  /**
   * Drops the cache and reloads it. If the reload fails, the cache stays empty and
   * the next read tries again, so routing never silently ignores a new closure.
   */
  async refresh(): Promise<void> {
    this.#cache = undefined;
    await this.#load();
  }

  #load(): Promise<Incident[]> {
    if (this.#cache) return this.#cache;
    const load = this.#repository.listCurrent(this.#now());
    this.#cache = load;
    load.catch(() => {
      if (this.#cache === load) this.#cache = undefined;
    });
    return load;
  }
}
