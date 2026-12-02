import type { Page } from '@playwright/test';

/** Automated runs must not load the map tile servers; the map works without them. */
export async function blockTiles(page: Page): Promise<void> {
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
}

/** The part of the Leaflet map (exposed by the page as window.__trfMap) used here. */
interface ExposedMap {
  latLngToContainerPoint(point: [number, number]): { x: number; y: number };
}
type MapWindow = Window & { __trfMap?: ExposedMap };

/** Where a coordinate is on screen, asked of the Leaflet map the page exposes. */
export async function screenPosition(
  page: Page,
  point: { lat: number; lng: number },
): Promise<{ x: number; y: number }> {
  await page.waitForFunction(
    () => (window as MapWindow).__trfMap && !document.querySelector('.leaflet-zoom-anim'),
  );
  await page.waitForTimeout(500);
  const position = await page.evaluate(({ lat, lng }) => {
    const map = (window as MapWindow).__trfMap;
    const container = document.querySelector('.leaflet-container');
    if (!map || !container) return null;
    const at = map.latLngToContainerPoint([lat, lng]);
    const box = container.getBoundingClientRect();
    return { x: box.left + at.x, y: box.top + at.y };
  }, point);
  if (!position) throw new Error('The map is not ready');
  return position;
}
