/**
 * Draws the search animation on two canvases: one accumulates every explored
 * node, the other is redrawn each frame to highlight the most recent ones. Tens
 * of thousands of points cost no DOM elements, and each frame draws only the new
 * ones (a full redraw happens only when the map view changes).
 */
import L from 'leaflet';
import type { Playback } from '@/lib/playback';

export interface ExplorationColors {
  explored: string;
  frontier: string;
}

const PANE = 'exploration';

export class ExplorationLayer extends L.Layer {
  readonly #points: L.LatLng[];
  readonly #playback: Playback;
  #colors: ExplorationColors;
  #base: HTMLCanvasElement | undefined;
  #recent: HTMLCanvasElement | undefined;
  /** How many points are already painted on the base canvas. */
  #painted = 0;
  #unsubscribe: (() => void) | undefined;

  constructor(
    coordinates: readonly [number, number][],
    playback: Playback,
    colors: ExplorationColors,
  ) {
    super();
    this.#points = coordinates.map(([lat, lng]) => L.latLng(lat, lng));
    this.#playback = playback;
    this.#colors = colors;
  }

  setColors(colors: ExplorationColors): void {
    this.#colors = colors;
    this.#redraw();
  }

  override onAdd(map: L.Map): this {
    const pane = map.getPane(PANE) ?? map.createPane(PANE);
    pane.style.zIndex = '450';
    pane.style.pointerEvents = 'none';
    this.#base = L.DomUtil.create('canvas', 'leaflet-zoom-hide', pane);
    this.#recent = L.DomUtil.create('canvas', 'leaflet-zoom-hide', pane);
    this.#base.setAttribute('data-testid', 'exploration-canvas');
    map.on('moveend zoomend resize', this.#redraw);
    this.#unsubscribe = this.#playback.subscribe(this.#advance);
    this.#redraw();
    return this;
  }

  override onRemove(map: L.Map): this {
    map.off('moveend zoomend resize', this.#redraw);
    this.#unsubscribe?.();
    this.#base?.remove();
    this.#recent?.remove();
    return this;
  }

  /** Sizes both canvases to the current view and repaints everything shown. */
  readonly #redraw = (): void => {
    const map = this._map as L.Map | undefined;
    if (!map || !this.#base || !this.#recent) return;
    const size = map.getSize();
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    const ratio = window.devicePixelRatio || 1;
    for (const canvas of [this.#base, this.#recent]) {
      L.DomUtil.setPosition(canvas, topLeft);
      canvas.width = size.x * ratio;
      canvas.height = size.y * ratio;
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
      canvas.getContext('2d')?.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    this.#painted = 0;
    this.#advance();
  };

  readonly #advance = (): void => {
    const map = this._map as L.Map | undefined;
    const base = this.#base?.getContext('2d');
    const recent = this.#recent?.getContext('2d');
    if (!map || !base || !recent) return;
    const { shown, speed, playing, total } = this.#playback.getState();
    const size = map.getSize();

    if (shown < this.#painted) {
      base.clearRect(0, 0, size.x, size.y);
      this.#painted = 0;
    }
    const dot = Math.max(4, Math.min(8, map.getZoom() - 9));
    this.#paint(map, base, this.#painted, shown, this.#colors.explored, dot);
    this.#painted = shown;

    recent.clearRect(0, 0, size.x, size.y);
    if (shown < total || playing) {
      // The wave front: what was explored in the last fraction of a second.
      const wave = Math.max(12, Math.round(speed * 0.2));
      this.#paint(map, recent, Math.max(0, shown - wave), shown, this.#colors.frontier, dot + 1.5);
    }
  };

  #paint(
    map: L.Map,
    context: CanvasRenderingContext2D,
    from: number,
    to: number,
    color: string,
    dot: number,
  ): void {
    context.fillStyle = color;
    const size = map.getSize();
    for (let i = from; i < to; i++) {
      const latLng = this.#points[i];
      if (!latLng) continue;
      const { x, y } = map.latLngToContainerPoint(latLng);
      if (x < -dot || y < -dot || x > size.x + dot || y > size.y + dot) continue;
      context.fillRect(x - dot / 2, y - dot / 2, dot, dot);
    }
  }
}
