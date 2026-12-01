import { CONGESTION_MULTIPLIERS } from '@trf/routing-core';
import type { CongestionLevel } from '@trf/shared';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { edgeTraffic, trafficProfiles, trafficState } from '../db/schema';
import type { TrafficProfiles } from './simulated-provider';
import type { LiveTrafficStore } from './traffic-service';

export async function loadTrafficProfiles(db: Database): Promise<TrafficProfiles> {
  const rows = await db.select().from(trafficProfiles);
  const profiles: TrafficProfiles = new Map();
  const mutable = profiles as Map<(typeof rows)[number]['roadType'], number[]>;
  for (const { roadType, hourOfDay, multiplier } of rows) {
    let hours = mutable.get(roadType);
    if (!hours) {
      hours = new Array<number>(24).fill(1);
      mutable.set(roadType, hours);
    }
    hours[hourOfDay] = multiplier;
  }
  return profiles;
}

/**
 * Stores the live state. `edge_traffic` only holds congested roads (a missing row
 * means free-flowing), and only rows whose level changed are rewritten.
 * `traffic_state` records when the state was last computed.
 */
export function createLiveTrafficStore(db: Database): LiveTrafficStore {
  return {
    load: (provider) =>
      db.transaction(
        async (tx) => {
          const [state] = await tx.select().from(trafficState).where(eq(trafficState.id, 1));
          if (state?.provider !== provider) return undefined;
          const rows = await tx
            .select({ edgeId: edgeTraffic.edgeId, level: edgeTraffic.level })
            .from(edgeTraffic);
          const { scenario, scenarioUntil, updatedAt } = state;
          return {
            updatedAt,
            congestion: new Map(rows.map((row) => [row.edgeId, row.level])),
            ...(scenario && scenarioUntil
              ? { scenario: { name: scenario, until: scenarioUntil } }
              : {}),
          };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ),

    save: async (provider, { congestion, updatedAt, scenario }) => {
      const ids: number[] = [];
      const levels: CongestionLevel[] = [];
      const multipliers: number[] = [];
      for (const [id, level] of congestion) {
        ids.push(id);
        levels.push(level);
        multipliers.push(CONGESTION_MULTIPLIERS[level]);
      }
      // Arrays are sent as single parameters, so size is not limited by the
      // number of bind parameters a statement may have.
      const at = updatedAt.toISOString();

      await db.transaction(async (tx) => {
        await tx.execute(sql`
          delete from ${edgeTraffic}
          where not exists (
            select 1 from unnest(${sql.param(ids)}::int[]) as wanted(id)
            where wanted.id = ${edgeTraffic.edgeId}
          )`);
        // Unchanged rows are filtered out first: letting ON CONFLICT discard them
        // is far slower. The join to edges skips roads that a re-import removed.
        await tx.execute(sql`
          insert into ${edgeTraffic} (edge_id, level, multiplier, updated_at)
          select incoming.edge_id, incoming.level, incoming.multiplier, ${at}::timestamptz
          from unnest(
            ${sql.param(ids)}::int[],
            ${sql.param(levels)}::congestion_level[],
            ${sql.param(multipliers)}::float8[]
          ) as incoming(edge_id, level, multiplier)
          join edges on edges.id = incoming.edge_id
          left join ${edgeTraffic} on ${edgeTraffic.edgeId} = incoming.edge_id
          where ${edgeTraffic.level} is distinct from incoming.level
          on conflict (edge_id) do update
            set level = excluded.level,
                multiplier = excluded.multiplier,
                updated_at = excluded.updated_at`);
        const state = {
          provider,
          updatedAt,
          scenario: scenario?.name ?? null,
          scenarioUntil: scenario?.until ?? null,
        };
        await tx
          .insert(trafficState)
          .values({ id: 1, ...state })
          .onConflictDoUpdate({ target: trafficState.id, set: state });
      });
    },
  };
}
