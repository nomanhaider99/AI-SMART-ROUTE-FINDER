import { BinaryHeap } from '../binary-heap';
import type { Entry, Frontier } from './engine';

/**
 * First in, first out (BFS). Each node is queued once, the first time it is
 * discovered, which yields a path with the fewest edges.
 */
export function queueFrontier(): Frontier {
  const items: Entry[] = [];
  const discovered = new Set<number>();
  let head = 0;

  const add = (entry: Entry) => {
    if (discovered.has(entry.index)) return;
    discovered.add(entry.index);
    items.push(entry);
  };

  return {
    take: () => items[head++],
    add,
    addSuccessors: (successors) => {
      for (const successor of successors) add(successor);
    },
  };
}

/**
 * Last in, first out (DFS), without recursion. A node may be on the stack several
 * times; the most recent copy wins, which reproduces recursive depth-first order.
 */
export function stackFrontier(): Frontier {
  const items: Entry[] = [];
  return {
    take: () => items.pop(),
    add: (entry) => {
      items.push(entry);
    },
    addSuccessors: (successors) => {
      // Pushed in reverse, so the first neighbour is explored first.
      for (const successor of successors.toReversed()) items.push(successor);
    },
  };
}

interface Ranked {
  readonly entry: Entry;
  readonly priority: number;
  readonly tieBreak: number;
  readonly sequence: number;
}

export interface PriorityRules {
  /** Lowest value is expanded first. */
  priority: (entry: Entry) => number;
  /** Decides between equal priorities; lowest first. */
  tieBreak?: (entry: Entry) => number;
  /**
   * `true`: a node's path is replaced when a cheaper one is found (UCS, A*).
   * `false`: the first path found to a node is kept (Greedy).
   */
  improvePaths: boolean;
}

/**
 * Best-first search. Remaining ties go to the entry added first, so results are
 * deterministic. Instead of decrease-key, a cheaper path adds a new entry and the
 * stale one is skipped once its node is closed.
 */
export function priorityFrontier({ priority, tieBreak, improvePaths }: PriorityRules): Frontier {
  const heap = new BinaryHeap<Ranked>(
    (a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak || a.sequence - b.sequence,
  );
  const bestCost = new Map<number, number>();
  let sequence = 0;

  const add = (entry: Entry) => {
    const known = bestCost.get(entry.index);
    if (known !== undefined && (!improvePaths || entry.g >= known)) return;
    bestCost.set(entry.index, entry.g);
    heap.push({
      entry,
      priority: priority(entry),
      tieBreak: tieBreak?.(entry) ?? 0,
      sequence: sequence++,
    });
  };

  return {
    take: () => heap.pop()?.entry,
    add,
    addSuccessors: (successors) => {
      for (const successor of successors) add(successor);
    },
  };
}
