import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPlaces,
  buildPlacesQuery,
  loadPlacesData,
  parsePlacesResponse,
  type PlaceElement,
} from './places';

const node = (
  id: number,
  lat: number,
  lon: number,
  tags: Record<string, string>,
): PlaceElement => ({
  type: 'node',
  id,
  lat,
  lon,
  tags,
});

describe('buildPlacesQuery', () => {
  it('asks for named places in the area, with centres for outlines', () => {
    const query = buildPlacesQuery({ south: 24.7, west: 66.6, north: 25.4, east: 67.5 });
    expect(query).toContain('[bbox:24.7,66.6,25.4,67.5]');
    expect(query).toContain('out center tags;');
    expect(query).toContain('chowk|chowrangi');
  });
});

describe('parsePlacesResponse', () => {
  it('rejects partial and empty answers', () => {
    expect(() => parsePlacesResponse('{"elements":[],"remark":"runtime error: timeout"}')).toThrow(
      'incomplete',
    );
    expect(() => parsePlacesResponse('{"elements":[]}')).toThrow('no places');
    expect(
      parsePlacesResponse('{"elements":[{"type":"node","id":1,"lat":1,"lon":2}]}'),
    ).toHaveLength(1);
  });
});

describe('buildPlaces', () => {
  const elements: PlaceElement[] = [
    node(1, 24.8, 67.05, { name: 'Defence', 'name:en': 'DHA Phase 5', place: 'suburb' }),
    node(2, 24.801, 67.051, { name: 'Dolmen Mall', shop: 'mall', alt_name: 'Dolmen;Dolmen City' }),
    node(3, 24.9, 67.1, { name: 'NIPA Chowrangi', highway: 'traffic_signals' }),
    node(4, 24.9, 67.1, { name: 'No class here', foo: 'bar' }),
    node(5, 24.9, 67.1, { place: 'suburb' }),
    node(6, 24.801, 67.051, { name: 'Dolmen Mall', shop: 'mall' }),
    {
      type: 'way',
      id: 7,
      center: { lat: 24.805, lon: 67.06 },
      tags: { name: 'Aga Khan', amenity: 'hospital' },
    },
    { type: 'way', id: 8, tags: { name: 'No centre', amenity: 'hospital' } },
    node(9, 24.7, 66.7, { name: 'مال', 'name:en': 'Far Away Mall', shop: 'mall' }),
  ];
  const rows = buildPlaces(elements);
  const byName = (name: string) => rows.find((row) => row.name === name);

  it('keeps only named, classifiable places with a position, once each', () => {
    expect(rows.map((row) => row.osmRef).sort()).toEqual(
      ['node/1', 'node/2', 'node/3', 'node/9', 'way/7'].sort(),
    );
  });

  it('prefers the English name and keeps the others as alternatives', () => {
    expect(byName('DHA Phase 5')?.altNames).toEqual(['Defence']);
    expect(byName('Dolmen Mall')?.altNames).toEqual(['Dolmen', 'Dolmen City']);
    expect(byName('Far Away Mall')?.altNames).toEqual(['مال']);
  });

  it('classifies places and takes outline positions from their centre', () => {
    expect(byName('DHA Phase 5')).toMatchObject({ kind: 'Neighbourhood', importance: 8 });
    expect(byName('NIPA Chowrangi')).toMatchObject({ kind: 'Chowk', importance: 7 });
    expect(byName('Aga Khan')).toMatchObject({ kind: 'Hospital', lat: 24.805, lng: 67.06 });
  });

  it('describes a place by the neighbourhood near it, when there is one', () => {
    expect(byName('Dolmen Mall')?.detail).toBe('Mall · near DHA Phase 5');
    expect(byName('Aga Khan')?.detail).toBe('Hospital · near DHA Phase 5');
    expect(byName('DHA Phase 5')?.detail).toBe('Neighbourhood');
    expect(byName('NIPA Chowrangi')?.detail).toBe('Chowk');
    expect(byName('Far Away Mall')?.detail).toBe('Mall');
  });
});

describe('loadPlacesData', () => {
  it('downloads once and then uses its cache for the same query', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'places-'));
    try {
      const raw =
        '{"elements":[{"type":"node","id":1,"lat":1,"lon":2,"tags":{"name":"A","place":"suburb"}}]}';
      let downloads = 0;
      const fetchRaw = () => {
        downloads++;
        return Promise.resolve(raw);
      };
      const options = {
        url: 'http://example.test',
        query: 'q1',
        cachePath: join(folder, 'places.json'),
        refresh: false,
        log: () => undefined,
        fetchRaw,
      };
      expect(await loadPlacesData(options)).toHaveLength(1);
      expect(await loadPlacesData(options)).toHaveLength(1);
      expect(downloads).toBe(1);
      await loadPlacesData({ ...options, query: 'q2' });
      await loadPlacesData({ ...options, refresh: true });
      expect(downloads).toBe(3);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
