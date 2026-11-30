import type { IncidentType } from '@trf/shared';
import { and, asc, eq, gt, lte } from 'drizzle-orm';
import type { Database } from '../db/client';
import { incidents } from '../db/schema';

export interface Incident {
  id: number;
  edgeId: number;
  type: IncidentType;
  bothDirections: boolean;
  reportedBy: number | null;
  startsAt: Date;
  endsAt: Date;
  active: boolean;
}

export type NewIncident = Omit<Incident, 'id' | 'active'>;

export interface IncidentRepository {
  /** Active incidents that have not ended; includes ones that start later. */
  listCurrent(now: Date): Promise<Incident[]>;
  findById(id: number): Promise<Incident | undefined>;
  create(incident: NewIncident): Promise<Incident>;
  deactivate(id: number): Promise<void>;
  /** Marks incidents that have ended as inactive. Returns how many changed. */
  deactivateExpired(now: Date): Promise<number>;
}

export function createIncidentRepository(db: Database): IncidentRepository {
  return {
    listCurrent: (now) =>
      db
        .select()
        .from(incidents)
        .where(and(eq(incidents.active, true), gt(incidents.endsAt, now)))
        .orderBy(asc(incidents.id)),

    findById: async (id) => {
      const [row] = await db.select().from(incidents).where(eq(incidents.id, id));
      return row;
    },

    create: async (incident) => {
      const [row] = await db.insert(incidents).values(incident).returning();
      if (!row) throw new Error('Insert into incidents returned no row');
      return row;
    },

    deactivate: async (id) => {
      await db.update(incidents).set({ active: false }).where(eq(incidents.id, id));
    },

    deactivateExpired: async (now) => {
      const rows = await db
        .update(incidents)
        .set({ active: false })
        .where(and(eq(incidents.active, true), lte(incidents.endsAt, now)))
        .returning({ id: incidents.id });
      return rows.length;
    },
  };
}
