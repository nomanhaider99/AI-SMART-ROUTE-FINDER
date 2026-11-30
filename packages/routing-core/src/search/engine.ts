/**
 * The graph-search loop shared by every algorithm. Algorithms differ only in
 * their frontier: which node comes out next, and when a better way to a node
 * replaces the previous one.
 *
 * Common rules:
 * - the goal test happens when a node is expanded (section 1A);
 * - expanded nodes form a closed set and are never reopened;
 * - closed edges are not actions.
 */
import { edgeCost } from '../cost';
import type { Arc, EdgeId, Graph, NodeId } from '../graph';
import type { SearchOptions, SearchResult, StopReason } from './types';

/** One frontier item: a node and the way it was reached. */
export interface Entry {
  readonly index: number;
  /** The last edge on the way here; undefined for the start node. */
  readonly via: Arc | undefined;
  readonly previous: Entry | undefined;
  /** Path cost from the start. */
  readonly g: number;
}

export interface Frontier {
  /** May return an entry whose node is already closed; the engine skips it. */
  take(): Entry | undefined;
  add(entry: Entry): void;
  /** Offers the successors of one expanded node, in neighbour order. */
  addSuccessors(successors: Entry[]): void;
}

export class UnknownNodeError extends Error {
  constructor(readonly nodeId: NodeId) {
    super(`Unknown node id ${nodeId}`);
    this.name = 'UnknownNodeError';
  }
}

export function runSearch(
  graph: Graph,
  startId: NodeId,
  goalId: NodeId,
  options: SearchOptions,
  createFrontier: (goalIndex: number) => Frontier,
): SearchResult {
  const clock = options.clock ?? Date.now;
  const startedAt = clock();

  const startIndex = graph.indexOf(startId);
  if (startIndex === undefined) throw new UnknownNodeError(startId);
  const goalIndex = graph.indexOf(goalId);
  if (goalIndex === undefined) throw new UnknownNodeError(goalId);

  const maxExpansions = options.maxExpansions ?? Number.POSITIVE_INFINITY;
  const frontier = createFrontier(goalIndex);
  const closed = new Uint8Array(graph.nodeCount);
  const queued = new Uint8Array(graph.nodeCount);
  let queuedCount = 0;
  let maxFrontier = 0;
  const exploredOrder: NodeId[] = [];
  let stopReason: StopReason = 'unreachable';
  let goalEntry: Entry | undefined;

  /** Counts distinct waiting nodes, so duplicates inside a frontier do not inflate it. */
  const noteQueued = (index: number) => {
    if (queued[index] === 1) return;
    queued[index] = 1;
    queuedCount++;
    maxFrontier = Math.max(maxFrontier, queuedCount);
  };

  frontier.add({ index: startIndex, via: undefined, previous: undefined, g: 0 });
  noteQueued(startIndex);

  for (let entry = frontier.take(); entry; entry = frontier.take()) {
    if (closed[entry.index] === 1) continue;
    if (exploredOrder.length >= maxExpansions) {
      stopReason = 'expansion-cap';
      break;
    }

    closed[entry.index] = 1;
    if (queued[entry.index] === 1) queuedCount--;
    exploredOrder.push(graph.nodeAt(entry.index).id);

    if (entry.index === goalIndex) {
      goalEntry = entry;
      stopReason = 'goal';
      break;
    }

    const successors: Entry[] = [];
    for (const arc of graph.arcsFrom(entry.index)) {
      if (closed[arc.toIndex] === 1) continue;
      const stepCost = edgeCost(arc.edge, options.mode, options.conditions?.(arc.edge));
      if (stepCost === Number.POSITIVE_INFINITY) continue;
      successors.push({ index: arc.toIndex, via: arc, previous: entry, g: entry.g + stepCost });
    }
    frontier.addSuccessors(successors);
    for (const successor of successors) noteQueued(successor.index);
  }

  const path: NodeId[] = [];
  const pathEdgeIds: EdgeId[] = [];
  let distanceM = goalEntry ? 0 : Number.POSITIVE_INFINITY;
  for (let step = goalEntry; step; step = step.previous) {
    path.push(graph.nodeAt(step.index).id);
    if (step.via) {
      pathEdgeIds.push(step.via.edge.id);
      distanceM += step.via.edge.lengthM;
    }
  }
  path.reverse();
  pathEdgeIds.reverse();

  return {
    found: goalEntry !== undefined,
    stopReason,
    path,
    pathEdgeIds,
    cost: goalEntry?.g ?? Number.POSITIVE_INFINITY,
    distanceM,
    nodesExpanded: exploredOrder.length,
    maxFrontier,
    runtimeMs: clock() - startedAt,
    exploredOrder,
  };
}
