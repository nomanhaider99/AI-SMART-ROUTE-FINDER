import type { Page } from '@playwright/test';

/** A 1x1 transparent PNG, served instead of real map tiles. */
const BLANK_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Automated runs must not load OpenStreetMap's tile servers. */
export async function blockTiles(page: Page): Promise<void> {
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_TILE }),
  );
}

/**
 * Where a coordinate is on screen. Worked out from a tile on the map, whose URL
 * says exactly which part of the world it shows.
 */
export async function screenPosition(
  page: Page,
  point: { lat: number; lng: number },
): Promise<{ x: number; y: number }> {
  await page.waitForFunction(() => !document.querySelector('.leaflet-zoom-anim'));
  await page.waitForTimeout(500);
  const position = await page.evaluate(({ lat, lng }) => {
    const container = document.querySelector('.leaflet-container');
    // Tiles of the current zoom level are in the last tile container.
    const levels = [...document.querySelectorAll<HTMLElement>('.leaflet-tile-container')];
    const level = levels.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
    const tile = level?.querySelector<HTMLImageElement>('img.leaflet-tile-loaded');
    const match = /\/(\d+)\/(\d+)\/(\d+)\.png/.exec(tile?.src ?? '');
    if (!container || !tile || !match) return null;
    const [z = 0, x = 0, y = 0] = match.slice(1).map(Number);
    const worldSize = 256 * 2 ** z;
    const sin = Math.sin((lat * Math.PI) / 180);
    const box = tile.getBoundingClientRect();
    const scale = box.width / 256;
    return {
      x: box.left + (((lng + 180) / 360) * worldSize - x * 256) * scale,
      y:
        box.top +
        ((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * worldSize - y * 256) * scale,
    };
  }, point);
  if (!position) throw new Error('The map is not ready');
  return position;
}
