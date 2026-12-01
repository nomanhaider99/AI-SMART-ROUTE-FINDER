'use client';

/**
 * The landing page's centrepiece: UCS and A* searching the same streets side by
 * side, using the same routing-core code as the map.
 */
import { SEARCH_ALGORITHMS, type SearchResult } from '@trf/routing-core';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { createDemoGrid, DEMO_COLUMNS, DEMO_ROWS, type DemoGrid } from '@/lib/demo-grid';
import { formatCount } from '@/lib/format';
import { Playback } from '@/lib/playback';

const NODES_PER_SECOND = 110;

function draw(
  canvas: HTMLCanvasElement,
  grid: DemoGrid,
  search: SearchResult,
  shown: number,
): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const css = getComputedStyle(canvas);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const at = (id: number): [number, number] => {
    const { x, y } = grid.position(id);
    return [x * width, y * height];
  };
  const line = (ids: readonly number[]) => {
    ids.forEach((id, index) => {
      const [x, y] = at(id);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
  };

  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = color('--input');
  context.globalAlpha = 0.45;
  context.lineWidth = 1.5;
  context.beginPath();
  for (const street of grid.streets) line(street);
  context.stroke();
  context.globalAlpha = 1;

  const radius = Math.max(2.2, width / 150);
  for (let i = 0; i < shown; i++) {
    const id = search.exploredOrder[i];
    if (id === undefined) continue;
    const [x, y] = at(id);
    const recent = i >= shown - 14 && shown < search.exploredOrder.length;
    context.fillStyle = color(recent ? '--marking' : '--route');
    context.beginPath();
    context.arc(x, y, recent ? radius * 1.35 : radius, 0, Math.PI * 2);
    context.fill();
  }

  if (shown >= search.exploredOrder.length) {
    context.beginPath();
    line(search.path);
    context.strokeStyle = color('--card');
    context.lineWidth = 8;
    context.stroke();
    context.strokeStyle = color('--marking');
    context.lineWidth = 4.5;
    context.stroke();
  }

  for (const [id, fill] of [
    [grid.startId, '--marking'],
    [grid.goalId, '--sign'],
  ] as const) {
    const [x, y] = at(id);
    context.beginPath();
    context.arc(x, y, radius * 2.4, 0, Math.PI * 2);
    context.fillStyle = color(fill);
    context.fill();
    context.lineWidth = 2.5;
    context.strokeStyle = color('--foreground');
    context.stroke();
  }
}

function Panel({
  title,
  note,
  grid,
  search,
  shown,
}: {
  title: string;
  note: string;
  grid: DemoGrid;
  search: SearchResult;
  shown: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const count = Math.min(shown, search.exploredOrder.length);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const paint = () => {
      draw(element, grid, search, count);
    };
    paint();
    // Repaint when the size or the colour theme changes.
    const resize = new ResizeObserver(paint);
    resize.observe(element);
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributeFilter: ['class'] });
    return () => {
      resize.disconnect();
      theme.disconnect();
    };
  }, [grid, search, count]);

  return (
    <figure className="rounded-lg border bg-card p-3">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span>
          <span className="text-lg font-extrabold">{title}</span>
          <span className="block text-sm text-muted-foreground">{note}</span>
        </span>
        <span className="text-right">
          <span className="block text-2xl font-extrabold tabular-nums">{formatCount(count)}</span>
          <span className="text-sm text-muted-foreground">nodes searched</span>
        </span>
      </figcaption>
      <canvas
        ref={canvas}
        className="mt-2 w-full"
        style={{ aspectRatio: `${DEMO_COLUMNS} / ${DEMO_ROWS}` }}
        role="img"
        aria-label={`${title} searches ${formatCount(search.nodesExpanded)} of ${formatCount(search.exploredOrder.length ? grid.graph.nodeCount : 0)} intersections before reaching the goal.`}
      />
    </figure>
  );
}

export function SearchDemo() {
  const demo = useMemo(() => {
    const grid = createDemoGrid();
    const run = (name: 'ucs' | 'astar') =>
      SEARCH_ALGORITHMS[name](grid.graph, grid.startId, grid.goalId, { mode: 'shortest' });
    return { grid, ucs: run('ucs'), astar: run('astar') };
  }, []);

  const [playback] = useState(() => {
    const created = new Playback(Math.max(demo.ucs.nodesExpanded, demo.astar.nodesExpanded));
    created.setSpeed(NODES_PER_SECOND);
    return created;
  });
  const { shown, total, playing } = useSyncExternalStore(
    playback.subscribe,
    playback.getState,
    playback.getState,
  );

  useEffect(() => {
    // With reduced motion, show the finished searches instead of animating.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) playback.seek(total);
    else playback.play();
    return () => {
      playback.pause();
    };
  }, [playback, total]);

  const finished = shown >= total;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <Panel
          title="Uniform-cost search"
          note="Searches every direction equally"
          grid={demo.grid}
          search={demo.ucs}
          shown={shown}
        />
        <Panel
          title="A*"
          note="Leans towards the goal"
          grid={demo.grid}
          search={demo.astar}
          shown={shown}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Button
          variant="outline"
          size="lg"
          onClick={() => {
            if (playing) playback.pause();
            else playback.play();
          }}
        >
          {playing ? (
            <Pause aria-hidden />
          ) : finished ? (
            <RotateCcw aria-hidden />
          ) : (
            <Play aria-hidden />
          )}
          {playing ? 'Pause' : finished ? 'Replay' : 'Play'}
        </Button>
        <p className="text-muted-foreground">
          {finished
            ? 'Both found the same shortest path. A* looked at far less of the map to find it.'
            : 'A sample street grid, searched by the same code the map uses.'}
        </p>
      </div>
    </div>
  );
}
