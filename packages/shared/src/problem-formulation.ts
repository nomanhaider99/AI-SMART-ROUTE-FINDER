/**
 * PLAN.md section 1A, as data for the app's Problem Formulation panel and page.
 * This is a graded deliverable: `apps/api/src/problem-formulation.test.ts` fails if this copy
 * and PLAN.md ever differ. Change both together, and only deliberately.
 */
export const PROBLEM_ELEMENTS = [
  {
    key: 'initialState',
    element: 'Initial state',
    definition: 'The intersection node where the user starts',
  },
  {
    key: 'stateSpace',
    element: 'State space',
    definition:
      'All road intersections (nodes) in the imported Karachi road graph, including dead ends and points where road attributes change',
  },
  {
    key: 'actions',
    element: 'Actions',
    definition: 'Drive along an outgoing road segment (edge) from the current node',
  },
  {
    key: 'transition',
    element: 'Transition model',
    definition: "Applying an action moves the agent to that edge's destination node",
  },
  {
    key: 'goalTest',
    element: 'Goal test',
    definition:
      'Current node equals the destination node, checked when the node is expanded (same for all algorithms)',
  },
  {
    key: 'pathCost',
    element: 'Path cost',
    definition:
      'Sum of edge costs: travel time in "fastest" mode (free-flow time x congestion multiplier x incident slowdown, if any), length in "shortest" mode. Closed edges are excluded',
  },
  {
    key: 'heuristic',
    element: 'Heuristic h(n)',
    definition:
      'Haversine distance to goal / max network speed (time mode) or Haversine distance (distance mode). Admissible and consistent, so A* with a closed set stays optimal',
  },
  {
    key: 'solution',
    element: 'Solution',
    definition: 'A sequence of edges (a path) from start to goal; optimal if its cost is minimal',
  },
] as const;

export type ProblemElementKey = (typeof PROBLEM_ELEMENTS)[number]['key'];

export const CONSISTENCY_CONDITIONS = [
  "Every edge's length_m is at least the Haversine distance between its end nodes (same formula and Earth radius, no rounding down).",
  'No edge speed exceeds the max network speed used in h(n).',
  'No traffic or incident multiplier, including jitter, is below 1.0.',
] as const;

export const PEAS = [
  {
    part: 'Performance measure',
    definition:
      'route cost (time or distance), search efficiency (nodes expanded, runtime), optimality.',
  },
  {
    part: 'Environment',
    definition:
      'dynamic road network with time-varying congestion and closures; fully observable at query time, deterministic per query, discrete, known map.',
  },
  { part: 'Actuators', definition: 'the route output (polyline, ETA, directions).' },
  { part: 'Sensors', definition: 'traffic simulator and incident reports.' },
] as const;

export const ENVIRONMENT_PROPERTIES =
  'single-agent, fully observable (per query), deterministic, sequential, semi-dynamic (traffic changes between queries, not during one search), discrete.';
