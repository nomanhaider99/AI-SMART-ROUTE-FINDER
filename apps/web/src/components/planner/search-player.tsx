'use client';

import type { Algorithm } from '@trf/shared';
import { Pause, Play, RotateCcw, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { ALGORITHM_NAMES, formatCount } from '@/lib/format';
import { sliderFromSpeed, speedFromSlider, type Playback } from '@/lib/playback';

export function SearchPlayer({
  algorithm,
  playback,
  onClose,
}: {
  algorithm: Algorithm;
  playback: Playback;
  onClose: () => void;
}) {
  const { shown, total, playing, speed } = useSyncExternalStore(
    playback.subscribe,
    playback.getState,
    playback.getState,
  );
  const finished = shown >= total;

  return (
    <section
      aria-label="Search animation"
      className="rounded-lg border bg-card/95 p-3 shadow-xl backdrop-blur-sm"
    >
      <div className="flex items-center gap-2">
        <Button
          size="icon-lg"
          className="size-10"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            if (playing) playback.pause();
            else playback.play();
          }}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
        <Button
          variant="outline"
          size="icon-lg"
          aria-label="Back to the beginning"
          onClick={() => {
            playback.pause();
            playback.seek(0);
          }}
        >
          <RotateCcw aria-hidden />
        </Button>
        <p className="min-w-0 flex-1 text-sm leading-tight">
          <strong>{ALGORITHM_NAMES[algorithm]} search</strong>
          <span className="block tabular-nums" data-testid="animation-progress">
            {formatCount(shown)} of {formatCount(total)} nodes
            {finished ? ', finished' : ''}
          </span>
        </p>
        <Button variant="ghost" size="icon-lg" aria-label="Close the animation" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>
      <input
        type="range"
        aria-label="Animation position"
        aria-valuetext={`${shown} of ${total} nodes`}
        className="mt-2 w-full accent-primary"
        min={0}
        max={total}
        value={shown}
        onChange={(event) => {
          playback.pause();
          playback.seek(Number(event.target.value));
        }}
      />
      <label className="mt-1 flex items-center gap-2 text-sm">
        <span className="shrink-0">Speed</span>
        <input
          type="range"
          aria-valuetext={`${speed} nodes per second`}
          className="w-full accent-primary"
          min={0}
          max={100}
          value={sliderFromSpeed(speed)}
          onChange={(event) => {
            playback.setSpeed(speedFromSlider(Number(event.target.value)));
          }}
        />
        <span className="w-24 shrink-0 text-right tabular-nums">{formatCount(speed)}/s</span>
      </label>
    </section>
  );
}
