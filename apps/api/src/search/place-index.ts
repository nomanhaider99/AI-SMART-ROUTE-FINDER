/**
 * Fast, forgiving search over the imported places. It runs in memory, so it can answer
 * while the user types and does not depend on the road graph being loaded.
 *
 * Matching is by words. Spellings are normalised (case, accents, hyphens) and common
 * local variants are treated as the same word (DHA and Defence, chowk and chowrangi).
 * Words match exactly, as a prefix (the word is still being typed) or, for longer words,
 * with a typing mistake or two.
 */
import type { Place } from '@trf/shared';

export interface PlaceRecord {
  name: string;
  altNames: readonly string[];
  kind: string;
  detail: string;
  importance: number;
  lat: number;
  lng: number;
}

/** Words that mean the same thing; each is replaced by the first (canonical) form. */
const SAME_WORD: Record<string, string> = {
  dha: 'defence',
  defense: 'defence',
  chowrangi: 'chowk',
  chorangi: 'chowk',
  churangi: 'chowk',
  chaurangi: 'chowk',
  chauraha: 'chowk',
  sadar: 'saddar',
  ph: 'phase',
  gulshane: 'gulshan',
};

/** Persian "of" (-e-, -i-): people leave it out, so it is not required to match. */
const OPTIONAL = new Set(['e', 'i', 'o']);

/** Misspellings of these are also recognised in a query, e.g. "chowrangee". */
const FUZZY_SYNONYMS = Object.keys(SAME_WORD).filter((word) => word.length >= 6);

function canonicalWord(word: string, forgiving: boolean): string {
  const known = SAME_WORD[word];
  if (known !== undefined) return known;
  if (forgiving && word.length >= 6) {
    const allowed = word.length >= 8 ? 2 : 1;
    const close = FUZZY_SYNONYMS.find(
      (candidate) =>
        candidate.startsWith(word.charAt(0)) && editDistance(word, candidate, allowed) <= allowed,
    );
    if (close !== undefined) return SAME_WORD[close] ?? word;
  }
  return word;
}

/** The normalised words of a text. `forgiving` also repairs misspelt local variants (queries only). */
export function wordsOf(text: string, forgiving = false): string[] {
  const plain = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return plain === '' ? [] : plain.split(' ').map((word) => canonicalWord(word, forgiving));
}

/** Edit distance, giving up (returning limit + 1) once it must exceed `limit`. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let smallest = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(
        (previous[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
      row.push(value);
      smallest = Math.min(smallest, value);
    }
    if (smallest > limit) return limit + 1;
    previous = row;
  }
  return previous[b.length] ?? limit + 1;
}

const EXACT = 3;
const PREFIX = 2;
const FUZZY = 1;

/** How well one query word matches one name word: 0 for no match. */
function wordScore(query: string, name: string): number {
  if (query === name) return EXACT;
  if (name.startsWith(query)) return PREFIX;
  // Typing mistakes: only for words long enough that one wrong letter is still unambiguous,
  // and the first letter must agree (people rarely get that wrong).
  if (query.length >= 4 && name.startsWith(query.charAt(0))) {
    const allowed = query.length >= 8 ? 2 : 1;
    if (editDistance(query, name.slice(0, query.length + allowed), allowed) <= allowed) {
      return FUZZY;
    }
    if (editDistance(query, name, allowed) <= allowed) return FUZZY;
  }
  return 0;
}

interface Variant {
  words: string[];
  compact: string;
}

interface Entry {
  record: PlaceRecord;
  /** The shown name first, then every alternative spelling. */
  variants: Variant[];
}

const variantOf = (text: string): Variant => {
  const words = wordsOf(text);
  return { words, compact: words.join('') };
};

/** The best score of a query against one spelling of a name; 0 when it does not match. */
function scoreVariant(
  required: readonly string[],
  optional: readonly string[],
  compactQuery: string,
  variant: Variant,
): number {
  if (variant.words.length === 0) return 0;
  const free = [...variant.words];
  let score = 0;
  let matched = 0;

  for (const word of required) {
    let best = 0;
    let bestIndex = -1;
    free.forEach((candidate, index) => {
      const value = wordScore(word, candidate);
      if (value > best) {
        best = value;
        bestIndex = index;
      }
    });
    if (best > 0) {
      score += best;
      matched++;
      free.splice(bestIndex, 1);
    }
  }

  if (matched < required.length) {
    // "nazimabad" typed as one word still finds "Nazim Abad", and the reverse.
    return compactQuery.length >= 4 && variant.compact.includes(compactQuery) ? 2 : 0;
  }

  for (const word of optional) {
    const index = free.findIndex((candidate) => candidate === word);
    if (index >= 0) {
      score += 0.5;
      free.splice(index, 1);
    }
  }

  // Prefer names that are mostly the query, and names that begin with it.
  score += 3 / (1 + free.length);
  if (required.length > 0 && variant.words[0] !== undefined) {
    const first = required[0];
    if (first !== undefined && wordScore(first, variant.words[0]) >= PREFIX) score += 1;
  }
  return score;
}

export interface PlaceSearcher {
  search(text: string, limit?: number): Place[];
  readonly size: number;
}

export function createPlaceSearcher(records: readonly PlaceRecord[]): PlaceSearcher {
  const entries: Entry[] = records.map((record) => ({
    record,
    variants: [record.name, ...record.altNames].map(variantOf),
  }));

  return {
    size: entries.length,
    search(text, limit = 6) {
      const words = wordsOf(text, true);
      const required = words.filter((word) => !OPTIONAL.has(word));
      // A query made only of such letters is taken literally.
      const needed = required.length > 0 ? required : words;
      const optional = required.length > 0 ? words.filter((word) => OPTIONAL.has(word)) : [];
      if (needed.length === 0) return [];
      const compactQuery = words.join('');

      const scored: { entry: Entry; score: number }[] = [];
      for (const entry of entries) {
        let best = 0;
        for (const variant of entry.variants) {
          best = Math.max(best, scoreVariant(needed, optional, compactQuery, variant));
        }
        if (best > 0) scored.push({ entry, score: best + entry.record.importance * 0.2 });
      }

      return scored
        .sort(
          (a, b) =>
            b.score - a.score ||
            a.entry.record.name.length - b.entry.record.name.length ||
            a.entry.record.name.localeCompare(b.entry.record.name),
        )
        .slice(0, limit)
        .map(({ entry: { record } }) => ({
          label: record.name,
          detail: record.detail,
          lat: record.lat,
          lng: record.lng,
          source: 'place' as const,
        }));
    },
  };
}

export interface PlaceSearch {
  /** Loads the places on first use. Fails (and tries again next time) if they cannot be read. */
  search(text: string, limit?: number): Promise<Place[]>;
}

export function createPlaceSearch(load: () => Promise<readonly PlaceRecord[]>): PlaceSearch {
  let loaded: Promise<PlaceSearcher> | undefined;
  return {
    async search(text, limit) {
      loaded ??= load().then(createPlaceSearcher);
      try {
        return (await loaded).search(text, limit);
      } catch (error) {
        loaded = undefined;
        throw error;
      }
    },
  };
}
