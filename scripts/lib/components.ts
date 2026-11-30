/**
 * Largest strongly connected component of a directed graph (Tarjan's algorithm,
 * iterative so that long roads cannot overflow the call stack).
 */
export function largestStronglyConnectedComponent(
  adjacency: ReadonlyMap<number, readonly number[]>,
): Set<number> {
  const index = new Map<number, number>();
  const lowLink = new Map<number, number>();
  const stack: number[] = [];
  const onStack = new Set<number>();
  let nextIndex = 0;
  let largest: number[] = [];

  const open = (node: number) => {
    index.set(node, nextIndex);
    lowLink.set(node, nextIndex);
    nextIndex++;
    stack.push(node);
    onStack.add(node);
    return { node, next: 0 };
  };

  const lower = (node: number, value: number) => {
    lowLink.set(node, Math.min(lowLink.get(node) ?? value, value));
  };

  for (const root of adjacency.keys()) {
    if (index.has(root)) continue;
    const frames = [open(root)];

    for (let frame = frames.at(-1); frame; frame = frames.at(-1)) {
      const neighbour = adjacency.get(frame.node)?.[frame.next];
      if (neighbour !== undefined) {
        frame.next++;
        const seen = index.get(neighbour);
        if (seen === undefined) frames.push(open(neighbour));
        else if (onStack.has(neighbour)) lower(frame.node, seen);
        continue;
      }

      frames.pop();
      const low = lowLink.get(frame.node);
      const parent = frames.at(-1);
      if (parent && low !== undefined) lower(parent.node, low);

      if (low === index.get(frame.node)) {
        const component = stack.splice(stack.lastIndexOf(frame.node));
        for (const member of component) onStack.delete(member);
        if (component.length > largest.length) largest = component;
      }
    }
  }

  return new Set(largest);
}
