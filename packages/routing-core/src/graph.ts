/**
 * The state space of PLAN.md section 1A: nodes are states, directed edges are
 * actions, and driving an edge moves to its destination node.
 */
import { haversineM, type LatLng } from './geo';

export type NodeId = number;
export type EdgeId = number;

export interface GraphNode extends LatLng {
  readonly id: NodeId;
}

export interface GraphEdge {
  readonly id: EdgeId;
  readonly from: NodeId;
  readonly to: NodeId;
  readonly lengthM: number;
  readonly speedLimitKmh: number;
}

/** An outgoing edge together with the dense index of its destination. */
export interface Arc {
  readonly edge: GraphEdge;
  readonly toIndex: number;
}

/**
 * Adjacency-list graph. Searches work with dense indices (0 .. nodeCount - 1) so
 * that per-node state fits in arrays; callers use node and edge ids.
 */
export interface Graph {
  readonly nodeCount: number;
  readonly edgeCount: number;
  /** Fastest speed limit of any edge; the time heuristic divides by it. */
  readonly maxSpeedKmh: number;
  indexOf(id: NodeId): number | undefined;
  nodeAt(index: number): GraphNode;
  node(id: NodeId): GraphNode | undefined;
  edge(id: EdgeId): GraphEdge | undefined;
  /** Outgoing arcs, ordered by destination id then edge id. */
  arcsFrom(index: number): readonly Arc[];
}

export class GraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphError';
  }
}

/** Floating-point slack when checking that a road is not shorter than a straight line. */
const LENGTH_TOLERANCE_M = 1e-6;

const compareArcs = (a: Arc, b: Arc): number => a.edge.to - b.edge.to || a.edge.id - b.edge.id;

/**
 * Builds a graph and rejects data that would break the guarantees of section 1A,
 * most importantly an edge shorter than the straight line between its ends, which
 * would make the heuristic inconsistent.
 */
export function createGraph(nodes: Iterable<GraphNode>, edges: Iterable<GraphEdge>): Graph {
  const nodeList: GraphNode[] = [];
  const indexById = new Map<NodeId, number>();
  for (const node of nodes) {
    if (indexById.has(node.id)) throw new GraphError(`Duplicate node id ${node.id}`);
    if (!Number.isFinite(node.lat) || !Number.isFinite(node.lng)) {
      throw new GraphError(`Node ${node.id} has invalid coordinates`);
    }
    indexById.set(node.id, nodeList.length);
    nodeList.push(node);
  }

  const adjacency: Arc[][] = nodeList.map(() => []);
  const edgeById = new Map<EdgeId, GraphEdge>();
  let maxSpeedKmh = 0;

  for (const edge of edges) {
    if (edgeById.has(edge.id)) throw new GraphError(`Duplicate edge id ${edge.id}`);
    const fromIndex = indexById.get(edge.from);
    const toIndex = indexById.get(edge.to);
    const from = fromIndex === undefined ? undefined : nodeList[fromIndex];
    const to = toIndex === undefined ? undefined : nodeList[toIndex];
    const outgoing = fromIndex === undefined ? undefined : adjacency[fromIndex];
    if (!from || !to || !outgoing || toIndex === undefined) {
      throw new GraphError(`Edge ${edge.id} refers to a missing node`);
    }
    if (!Number.isFinite(edge.speedLimitKmh) || edge.speedLimitKmh <= 0) {
      throw new GraphError(`Edge ${edge.id} has an invalid speed limit`);
    }
    if (!Number.isFinite(edge.lengthM) || edge.lengthM < 0) {
      throw new GraphError(`Edge ${edge.id} has an invalid length`);
    }
    if (edge.lengthM < haversineM(from, to) - LENGTH_TOLERANCE_M) {
      throw new GraphError(`Edge ${edge.id} is shorter than the straight line between its ends`);
    }
    edgeById.set(edge.id, edge);
    outgoing.push({ edge, toIndex });
    maxSpeedKmh = Math.max(maxSpeedKmh, edge.speedLimitKmh);
  }

  // A fixed neighbour order makes every search independent of input order.
  for (const arcs of adjacency) arcs.sort(compareArcs);

  return {
    nodeCount: nodeList.length,
    edgeCount: edgeById.size,
    maxSpeedKmh,
    indexOf: (id) => indexById.get(id),
    nodeAt: (index) => {
      const node = nodeList[index];
      if (!node) throw new GraphError(`No node at index ${index}`);
      return node;
    },
    node: (id) => {
      const index = indexById.get(id);
      return index === undefined ? undefined : nodeList[index];
    },
    edge: (id) => edgeById.get(id),
    arcsFrom: (index) => adjacency[index] ?? [],
  };
}
