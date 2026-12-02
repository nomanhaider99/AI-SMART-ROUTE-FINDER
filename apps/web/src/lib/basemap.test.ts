import { describe, expect, it } from 'vitest';
import { withEnglishLabels, type MapStyle } from './basemap';

const ENGLISH = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];

const style: MapStyle = {
  version: 8,
  layers: [
    { id: 'land', type: 'fill' },
    {
      id: 'suburb',
      type: 'symbol',
      layout: {
        'text-size': 12,
        'text-field': [
          'case',
          ['has', 'name:nonlatin'],
          ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']],
          ['coalesce', ['get', 'name_en'], ['get', 'name']],
        ],
      },
    },
    { id: 'shield', type: 'symbol', layout: { 'text-field': ['to-string', ['get', 'ref']] } },
  ],
};

describe('withEnglishLabels', () => {
  const result = withEnglishLabels(style);

  it('labels places with the English name, never the original script', () => {
    expect(result.layers[1]?.layout?.['text-field']).toEqual(ENGLISH);
    expect(JSON.stringify(result.layers[1])).not.toContain('nonlatin');
  });

  it('keeps the other layout settings', () => {
    expect(result.layers[1]?.layout?.['text-size']).toBe(12);
  });

  it('leaves layers without labels, and road numbers, alone', () => {
    expect(result.layers[0]).toBe(style.layers[0]);
    expect(result.layers[2]).toBe(style.layers[2]);
  });

  it('does not change the style it is given', () => {
    expect(JSON.stringify(style.layers[1])).toContain('nonlatin');
  });
});
