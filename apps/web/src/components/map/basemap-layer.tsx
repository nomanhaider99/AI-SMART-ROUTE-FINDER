'use client';

/**
 * The base map: OpenFreeMap vector tiles with English labels, drawn by MapLibre inside
 * Leaflet. If the style cannot load (offline, blocked, no WebGL) the map still works
 * with the routes on a blank background.
 */
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import {
  BASEMAP_ATTRIBUTION,
  BASEMAP_STYLE_URL,
  withEnglishLabels,
  type MapStyle,
} from '@/lib/basemap';

export function BasemapLayer() {
  const map = useMap();

  useEffect(() => {
    let layer: ReturnType<typeof maplibreGL> | undefined;
    const state = { cancelled: false };
    map.attributionControl.addAttribution(BASEMAP_ATTRIBUTION);

    void (async () => {
      try {
        const response = await fetch(BASEMAP_STYLE_URL);
        if (!response.ok) return;
        const style = withEnglishLabels((await response.json()) as MapStyle);
        if (state.cancelled) return;
        // maplibre-gl accepts the style as an object; its own types are stricter than ours.
        layer = maplibreGL({ style: style as unknown as string }).addTo(map);
      } catch {
        // No base map; everything else still works.
      }
    })();

    return () => {
      state.cancelled = true;
      map.attributionControl.removeAttribution(BASEMAP_ATTRIBUTION);
      layer?.remove();
    };
  }, [map]);

  return null;
}
