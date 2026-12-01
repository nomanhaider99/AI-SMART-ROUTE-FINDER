import type { Algorithm, CongestionLevel, RouteMode, TrafficScenario } from '@trf/shared';

export const ALGORITHM_NAMES: Record<Algorithm, string> = {
  bfs: 'BFS',
  dfs: 'DFS',
  ucs: 'UCS',
  greedy: 'Greedy',
  astar: 'A*',
};

export const ALGORITHM_SUMMARIES: Record<Algorithm, string> = {
  bfs: 'Breadth-first: fewest road segments, ignoring how long they are.',
  dfs: 'Depth-first: follows one road as far as it goes. Rarely a good route.',
  ucs: 'Uniform-cost (Dijkstra): always optimal, searches in every direction.',
  greedy: 'Greedy best-first: heads straight for the goal. Fast, not optimal.',
  astar: 'A*: cost so far plus an estimate to the goal. Optimal and focused.',
};

export const MODE_NAMES: Record<RouteMode, string> = {
  fastest: 'Fastest',
  shortest: 'Shortest',
};

export const SCENARIO_NAMES: Record<TrafficScenario, string> = {
  normal: 'Normal traffic',
  rush_hour: 'Rush hour',
  major_event: 'Major event',
  night: 'Night',
};

export const CONGESTION_NAMES: Record<CongestionLevel, string> = {
  free: 'Free',
  light: 'Light',
  moderate: 'Moderate',
  heavy: 'Heavy',
  standstill: 'Standstill',
};

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export const formatCount = (value: number): string => integer.format(value);

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(metres < 100_000 ? 1 : 0)} km`;
}

export const formatRuntime = (milliseconds: number): string =>
  milliseconds < 10 ? `${milliseconds.toFixed(1)} ms` : `${integer.format(milliseconds)} ms`;

/** Cost as the algorithm measured it: seconds in fastest mode, metres in shortest. */
export const formatCost = (cost: number, mode: RouteMode): string =>
  mode === 'fastest' ? formatDuration(cost) : formatDistance(cost);

const KARACHI = 'Asia/Karachi';

const timeOfDay = new Intl.DateTimeFormat('en-GB', {
  timeZone: KARACHI,
  hour: '2-digit',
  minute: '2-digit',
});
const dayAndTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: KARACHI,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export const formatClock = (iso: string): string => timeOfDay.format(new Date(iso));
export const formatDateTime = (iso: string): string => dayAndTime.format(new Date(iso));

/*
 * Departure times are always Karachi time (UTC+5, no daylight saving), whatever
 * the visitor's own time zone is.
 */
const KARACHI_OFFSET = '+05:00';
const OFFSET_MS = 5 * 60 * 60 * 1000;
export const LOCAL_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** A `datetime-local` value, read as Karachi time, as ISO 8601 with offset. */
export const karachiToIso = (local: string): string => `${local}:00${KARACHI_OFFSET}`;

/** An instant as a `datetime-local` value in Karachi time. */
export const toKarachiLocal = (time: Date): string =>
  new Date(time.getTime() + OFFSET_MS).toISOString().slice(0, 16);
