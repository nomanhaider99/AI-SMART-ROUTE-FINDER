import { describe, expect, it } from 'vitest';
import { createPlaceSearch, createPlaceSearcher, wordsOf, type PlaceRecord } from './place-index';

const place = (name: string, extra: Partial<PlaceRecord> = {}): PlaceRecord => ({
  name,
  altNames: [],
  kind: 'Neighbourhood',
  detail: 'Neighbourhood',
  importance: 5,
  lat: 24.9,
  lng: 67.1,
  ...extra,
});

const records = [
  place('Gulshan-e-Hadeed', { importance: 8 }),
  place('Gulshan-e-Iqbal', { importance: 8 }),
  place('DHA Phase 5', { altNames: ['Defence Phase 5'] }),
  place('DHA Phase 6'),
  place('Nazimabad', { altNames: ['Nazim Abad'] }),
  place('NIPA Chowrangi', { kind: 'Chowk', importance: 7 }),
  place('Dolmen Mall Clifton', { kind: 'Mall', importance: 8 }),
  place('Karachi Grammar School', { kind: 'School', importance: 4 }),
  place('Saddar', { importance: 8 }),
];
const search = createPlaceSearcher(records);
const labels = (text: string) => search.search(text).map((found) => found.label);

describe('wordsOf', () => {
  it('lowercases, ignores punctuation and accents and unifies local variants', () => {
    expect(wordsOf('Gulshan-e-Hadeed')).toEqual(['gulshan', 'e', 'hadeed']);
    expect(wordsOf('Café  DHA, Ph 5')).toEqual(['cafe', 'defence', 'phase', '5']);
    expect(wordsOf('chowrangee', true)).toEqual(['chowk']);
    expect(wordsOf('chowrangee')).toEqual(['chowrangee']);
    expect(wordsOf('  ---  ')).toEqual([]);
  });
});

describe('place search', () => {
  it('finds places however the hyphens and spaces are typed', () => {
    expect(labels('Gulshan e Hadeed')[0]).toBe('Gulshan-e-Hadeed');
    expect(labels('gulshan-e-hadeed')[0]).toBe('Gulshan-e-Hadeed');
    expect(labels('Gulshan Hadeed')[0]).toBe('Gulshan-e-Hadeed');
  });

  it('treats DHA and Defence as the same word', () => {
    expect(labels('Defence phase 5')[0]).toBe('DHA Phase 5');
    expect(labels('dha ph 5')[0]).toBe('DHA Phase 5');
    expect(labels('Defence phase 5')).not.toContain('DHA Phase 6');
  });

  it('treats chowk and chowrangi as the same word', () => {
    expect(labels('NIPA chowk')[0]).toBe('NIPA Chowrangi');
  });

  it('matches words still being typed', () => {
    expect(labels('gulsh').sort()).toEqual(['Gulshan-e-Hadeed', 'Gulshan-e-Iqbal']);
    expect(labels('dolm ma')[0]).toBe('Dolmen Mall Clifton');
  });

  it('tolerates a typing mistake in longer words', () => {
    expect(labels('Nipa chowrangee')[0]).toBe('NIPA Chowrangi');
    expect(labels('Clifto')).toContain('Dolmen Mall Clifton');
    expect(labels('Gulshn Hadeed')[0]).toBe('Gulshan-e-Hadeed');
  });

  it('matches words run together or split apart', () => {
    expect(labels('nazim abad')[0]).toBe('Nazimabad');
    expect(labels('karachigrammar')).toContain('Karachi Grammar School');
  });

  it('ranks the better and more important place first', () => {
    expect(labels('gulshan')[0]).toMatch(/^Gulshan/);
    expect(labels('saddar')[0]).toBe('Saddar');
  });

  it('finds nothing for text that matches nothing, and for blank text', () => {
    expect(labels('zzzzqq')).toEqual([]);
    expect(labels('--')).toEqual([]);
  });

  it('describes results and limits how many are returned', () => {
    const [first] = search.search('mall');
    expect(first).toMatchObject({ label: 'Dolmen Mall Clifton', source: 'place' });
    expect(search.search('gulshan', 1)).toHaveLength(1);
    expect(search.size).toBe(records.length);
  });

  it('takes a query made only of optional letters literally', () => {
    expect(createPlaceSearcher([place('E Block')]).search('e')).toHaveLength(1);
  });
});

describe('lazy place search', () => {
  it('loads once, and tries again after a failed load', async () => {
    let calls = 0;
    const lazy = createPlaceSearch(() => {
      calls++;
      return calls === 1 ? Promise.reject(new Error('down')) : Promise.resolve(records);
    });
    await expect(lazy.search('saddar')).rejects.toThrow('down');
    await expect(lazy.search('saddar')).resolves.toHaveLength(1);
    await lazy.search('saddar');
    expect(calls).toBe(2);
  });
});
