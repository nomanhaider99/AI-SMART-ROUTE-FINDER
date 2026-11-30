import { describe, expect, it, vi } from 'vitest';
import { lineGraph } from '../testing/fixtures';
import { GraphStore, type GraphData } from './graph-store';

const deferred = () => {
  let resolve: (data: GraphData) => void = () => undefined;
  const promise = new Promise<GraphData>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('GraphStore', () => {
  it('loads once, however many requests arrive', async () => {
    const load = vi.fn(() => Promise.resolve(lineGraph()));
    const store = new GraphStore(load);
    const [first, second] = await Promise.all([store.get(), store.get()]);
    const third = await store.get();
    expect(load).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('swaps in a new graph on refresh', async () => {
    const load = vi.fn(() => Promise.resolve(lineGraph()));
    const store = new GraphStore(load);
    const before = await store.get();
    const after = await store.refresh();
    expect(after).not.toBe(before);
    await expect(store.get()).resolves.toBe(after);
  });

  it('runs a refresh requested during a load afterwards, so it is never stale', async () => {
    const loads = [deferred(), deferred()];
    let calls = 0;
    const store = new GraphStore(() => {
      const next = loads[calls++];
      if (!next) throw new Error('unexpected load');
      return next.promise;
    });

    const first = store.get();
    const second = store.refresh();
    await Promise.resolve();
    expect(calls).toBe(1);
    loads[0]?.resolve(lineGraph());
    await first;
    loads[1]?.resolve(lineGraph());
    await expect(second).resolves.not.toBe(await first);
    expect(calls).toBe(2);
  });

  it('keeps the old graph when a refresh fails', async () => {
    const load = vi
      .fn<() => Promise<GraphData>>()
      .mockResolvedValueOnce(lineGraph())
      .mockRejectedValue(new Error('db down'));
    const store = new GraphStore(load);
    const before = await store.get();
    await expect(store.refresh()).rejects.toMatchObject({ code: 'GRAPH_UNAVAILABLE' });
    await expect(store.get()).resolves.toBe(before);
  });

  it('retries after a failed first load', async () => {
    const onError = vi.fn();
    const load = vi
      .fn<() => Promise<GraphData>>()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue(lineGraph());
    const store = new GraphStore(load, { onError });
    await expect(store.get()).rejects.toMatchObject({ status: 503 });
    await expect(store.get()).resolves.toBeDefined();
    expect(onError).toHaveBeenCalledOnce();
  });

  it('does not cache an empty graph', async () => {
    const load = vi
      .fn<() => Promise<GraphData>>()
      .mockResolvedValueOnce({ nodes: [], edges: [] })
      .mockResolvedValue(lineGraph());
    const store = new GraphStore(load);
    await expect(store.get()).rejects.toMatchObject({ code: 'GRAPH_EMPTY' });
    await expect(store.get()).resolves.toBeDefined();
  });
});
