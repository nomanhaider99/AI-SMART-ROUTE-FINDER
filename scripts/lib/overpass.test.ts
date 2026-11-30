import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadRoadData, parseOverpassResponse } from './overpass';

const raw = JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 24.8, lon: 67 }] });

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'overpass-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const options = (fetchRaw: () => Promise<string>, query = 'q1', refresh = false) => ({
  url: 'http://overpass.invalid',
  query,
  cachePath: join(directory, 'data', 'roads.json'),
  refresh,
  log: () => undefined,
  fetchRaw,
});

describe('loadRoadData', () => {
  it('downloads once, then works offline from the cache', async () => {
    const online = vi.fn(() => Promise.resolve(raw));
    await loadRoadData(options(online));
    const offline = vi.fn(() => Promise.reject(new Error('offline')));
    await expect(loadRoadData(options(offline))).resolves.toHaveLength(1);
    expect(offline).not.toHaveBeenCalled();
    await expect(readFile(join(directory, 'data', 'roads.json'), 'utf8')).resolves.toBe(raw);
  });

  it('downloads again when the query changes or a refresh is requested', async () => {
    const fetchRaw = vi.fn(() => Promise.resolve(raw));
    await loadRoadData(options(fetchRaw));
    await loadRoadData(options(fetchRaw, 'q2'));
    await loadRoadData(options(fetchRaw, 'q2', true));
    expect(fetchRaw).toHaveBeenCalledTimes(3);
  });

  it('does not cache a partial response', async () => {
    const partial = JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' });
    await expect(loadRoadData(options(() => Promise.resolve(partial)))).rejects.toThrow(
      /incomplete/,
    );
    await expect(readFile(join(directory, 'data', 'roads.json'))).rejects.toThrow();
  });
});

describe('parseOverpassResponse', () => {
  it('rejects an empty result', () => {
    expect(() => parseOverpassResponse('{"elements":[]}')).toThrow(/no road data/);
  });
});
