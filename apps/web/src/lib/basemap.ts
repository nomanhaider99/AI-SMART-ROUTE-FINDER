/**
 * The base map is a vector map from OpenFreeMap (OpenStreetMap data, no API key).
 * Vector tiles let the app choose the label language, so places such as Saddar and
 * Mehmoodabad are shown in English instead of Urdu.
 */
export const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

export const BASEMAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, <a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://openmaptiles.org">OpenMapTiles</a>';

/** English name if the map data has one, else the Latin-script name, else the local one. */
const ENGLISH_NAME = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];

interface StyleLayer {
  layout?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface MapStyle {
  layers: StyleLayer[];
  [key: string]: unknown;
}

const mentionsName = (value: unknown): boolean => JSON.stringify(value).includes('name');

/**
 * Makes every place, road and water label use the English name only. The stock style
 * shows the Latin name and then the original-script name below it; labels without a
 * name (road numbers) are left alone.
 */
export function withEnglishLabels(style: MapStyle): MapStyle {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const field = layer.layout?.['text-field'];
      if (field === undefined || !mentionsName(field)) return layer;
      return { ...layer, layout: { ...layer.layout, 'text-field': ENGLISH_NAME } };
    }),
  };
}
