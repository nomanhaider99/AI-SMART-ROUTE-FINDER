import {
  simulateTrafficSchema,
  type AdminIncident,
  type TrafficScenarioResponse,
} from '@trf/shared';
import { Router } from 'express';
import type { AdminRepository } from '../admin/admin-repository';
import { currentUser, requireAuth, requireRole, type AuthDependencies } from '../auth/middleware';
import type { GraphStore } from '../graph/graph-store';
import type { TrafficService } from '../traffic/traffic-service';

const INCIDENT_LIMIT = 200;

export interface AdminDependencies {
  auth: AuthDependencies;
  adminRepository: AdminRepository;
  graphStore: Pick<GraphStore, 'get'>;
  trafficService: TrafficService;
  now?: () => Date;
}

export function createAdminRouter(deps: AdminDependencies): Router {
  const now = () => deps.now?.() ?? new Date();
  const router = Router();
  // Everything here needs the admin role, read from the database on each request.
  router.use(requireAuth(deps.auth), requireRole('admin'));

  router.get('/stats', async (_req, res) => {
    res.json(await deps.adminRepository.stats(now()));
  });

  router.get('/incidents', async (_req, res) => {
    const [snapshot, rows] = await Promise.all([
      deps.graphStore.get(),
      deps.adminRepository.recentIncidents(INCIDENT_LIMIT),
    ]);
    const time = now();
    res.json({
      incidents: rows.map((row): AdminIncident => ({
        id: row.id,
        edgeId: row.edgeId,
        type: row.type,
        bothDirections: row.bothDirections,
        roadName: snapshot.roads.get(row.edgeId)?.name ?? null,
        reporterEmail: row.reporterEmail,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        // The cleanup job also deactivates ended incidents, so check the time first.
        status: row.endsAt <= time ? 'ended' : row.active ? 'open' : 'resolved',
      })),
    });
  });

  async function describe(): Promise<TrafficScenarioResponse> {
    const { trafficRoads } = await deps.graphStore.get();
    const [scenario, view] = await Promise.all([
      deps.trafficService.activeScenario(),
      deps.trafficService.trafficAt(now(), trafficRoads),
    ]);
    return {
      scenario: scenario?.name ?? 'normal',
      until: scenario?.until.toISOString() ?? null,
      congestedEdges: view.congestion.size,
      totalEdges: trafficRoads.length,
    };
  }

  router.get('/traffic', async (_req, res) => {
    res.json(await describe());
  });

  router.post('/traffic/simulate', async (req, res) => {
    const { scenario, durationMinutes } = simulateTrafficSchema.parse(req.body);
    const { trafficRoads } = await deps.graphStore.get();
    await deps.trafficService.setScenario(
      scenario === 'normal'
        ? undefined
        : { name: scenario, until: new Date(now().getTime() + durationMinutes * 60_000) },
      trafficRoads,
    );
    req.log.info(
      { adminId: currentUser(req).id, scenario, durationMinutes },
      'Traffic scenario changed',
    );
    res.json(await describe());
  });

  return router;
}
