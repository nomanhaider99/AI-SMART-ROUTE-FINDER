import {
  createIncidentSchema,
  DEFAULT_INCIDENT_MINUTES,
  idParamsSchema,
  MAX_INCIDENT_AHEAD_DAYS,
  MAX_INCIDENT_DAYS,
  type IncidentDto,
} from '@trf/shared';
import { Router } from 'express';
import {
  currentUser,
  optionalAuth,
  requireAuth,
  type AuthDependencies,
  type AuthUser,
} from '../auth/middleware';
import type { GraphStore } from '../graph/graph-store';
import { twinOf } from '../graph/graph-store';
import { HttpError } from '../http/errors';
import type { RateLimiters } from '../http/rate-limit';
import type { Incident } from '../incidents/incident-repository';
import type { IncidentService } from '../incidents/incident-service';

export interface IncidentDependencies {
  auth: AuthDependencies;
  graphStore: Pick<GraphStore, 'get'>;
  incidentService: IncidentService;
  now?: () => Date;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const mayResolve = (incident: Incident, user: AuthUser): boolean =>
  user.role === 'admin' || incident.reportedBy === user.id;

export function createIncidentRouter(deps: IncidentDependencies, limits: RateLimiters): Router {
  const { auth, graphStore, incidentService, now = () => new Date() } = deps;
  const router = Router();

  /** Never exposes who reported an incident, only whether the viewer did. */
  async function present(incidents: Incident[], viewer: AuthUser | undefined) {
    const snapshot = await graphStore.get();
    return incidents.map((incident): IncidentDto => {
      const road = snapshot.roads.get(incident.edgeId);
      const twin = incident.bothDirections ? twinOf(snapshot, incident.edgeId) : undefined;
      return {
        id: incident.id,
        edgeId: incident.edgeId,
        affectedEdgeIds: twin === undefined ? [incident.edgeId] : [incident.edgeId, twin],
        type: incident.type,
        bothDirections: incident.bothDirections,
        startsAt: incident.startsAt.toISOString(),
        endsAt: incident.endsAt.toISOString(),
        active: incident.active && incident.endsAt > now(),
        roadName: road?.name ?? null,
        geometry: road?.geometry ?? [],
        mine: incident.reportedBy === viewer?.id,
        canResolve: viewer !== undefined && mayResolve(incident, viewer),
      };
    });
  }

  async function findOr404(id: number): Promise<Incident> {
    const incident = await incidentService.findById(id);
    if (!incident) throw new HttpError(404, 'INCIDENT_NOT_FOUND', `No incident with id ${id}`);
    return incident;
  }

  router.get('/', optionalAuth(auth), async (req, res) => {
    res.json({ incidents: await present(await incidentService.current(), req.user) });
  });

  router.get('/:id', optionalAuth(auth), async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const [incident] = await present([await findOr404(id)], req.user);
    res.json({ incident });
  });

  router.post('/', requireAuth(auth), limits.incidentReport, async (req, res) => {
    const user = currentUser(req);
    const input = createIncidentSchema.parse(req.body);
    const time = now();
    const startsAt = input.startsAt ? new Date(input.startsAt) : time;
    const endsAt = input.endsAt
      ? new Date(input.endsAt)
      : new Date(startsAt.getTime() + DEFAULT_INCIDENT_MINUTES * MINUTE_MS);

    const invalid = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);
    if (endsAt <= startsAt) throw invalid('endsAt must be after startsAt');
    if (endsAt <= time) throw invalid('endsAt must be in the future');
    if (endsAt.getTime() - startsAt.getTime() > MAX_INCIDENT_DAYS * DAY_MS) {
      throw invalid(`An incident may last at most ${MAX_INCIDENT_DAYS} days`);
    }
    if (startsAt.getTime() - time.getTime() > MAX_INCIDENT_AHEAD_DAYS * DAY_MS) {
      throw invalid(`startsAt may be at most ${MAX_INCIDENT_AHEAD_DAYS} days ahead`);
    }

    const snapshot = await graphStore.get();
    if (!snapshot.graph.edge(input.edgeId)) {
      throw new HttpError(404, 'EDGE_NOT_FOUND', `No road segment with id ${input.edgeId}`);
    }

    const created = await incidentService.report({
      edgeId: input.edgeId,
      type: input.type,
      bothDirections: input.bothDirections,
      reportedBy: user.id,
      startsAt,
      endsAt,
    });
    const [incident] = await present([created], user);
    res.status(201).json({ incident });
  });

  router.delete('/:id', requireAuth(auth), async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const incident = await findOr404(id);
    if (!mayResolve(incident, currentUser(req))) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the reporter or an admin can resolve this');
    }
    // Resolving twice is harmless.
    if (incident.active) await incidentService.resolve(id);
    res.status(204).end();
  });

  return router;
}
