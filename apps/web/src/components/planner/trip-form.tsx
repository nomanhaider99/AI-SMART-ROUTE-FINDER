'use client';

import { ALGORITHMS, ROUTE_MODES, type Algorithm, type RouteMode } from '@trf/shared';
import { GitCompareArrows, Navigation } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ALGORITHM_NAMES, ALGORITHM_SUMMARIES, MODE_NAMES, toKarachiLocal } from '@/lib/format';
import { cn } from '@/lib/utils';

/** A row of radio buttons styled as one control. Arrow keys move between them. */
function Segmented<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold">{legend}</legend>
      <div className="mt-1 flex overflow-hidden rounded-md border border-input bg-card">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              'flex-1 cursor-pointer border-r border-input px-1 py-2 text-center text-sm font-semibold last:border-r-0',
              'has-focus-visible:outline-3 has-focus-visible:-outline-offset-3 has-focus-visible:outline-ring',
              value === option.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => {
                onChange(option.value);
              }}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface TripSettings {
  algorithm: Algorithm;
  mode: RouteMode;
  departure: string | null;
}

export function TripForm({
  fields,
  settings,
  onChange,
  onSwap,
  canRun,
  running,
  onRun,
}: {
  fields: ReactNode;
  settings: TripSettings;
  onChange: (change: Partial<TripSettings>) => void;
  onSwap: () => void;
  canRun: boolean;
  running: 'single' | 'compare' | undefined;
  onRun: (kind: 'single' | 'compare') => void;
}) {
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canRun) onRun('single');
      }}
    >
      {fields}
      <button
        type="button"
        className="text-sm font-semibold text-primary underline underline-offset-4"
        onClick={onSwap}
      >
        Swap start and destination
      </button>

      <div>
        <Segmented
          legend="Algorithm"
          name="algorithm"
          options={ALGORITHMS.map((value) => ({ value, label: ALGORITHM_NAMES[value] }))}
          value={settings.algorithm}
          onChange={(algorithm) => {
            onChange({ algorithm });
          }}
        />
        <p className="mt-1.5 text-sm text-muted-foreground">
          {ALGORITHM_SUMMARIES[settings.algorithm]}
        </p>
      </div>

      <Segmented
        legend="Find the"
        name="mode"
        options={ROUTE_MODES.map((value) => ({
          value,
          label: `${MODE_NAMES[value]} route`,
        }))}
        value={settings.mode}
        onChange={(mode) => {
          onChange({ mode });
        }}
      />

      <fieldset>
        <legend className="text-sm font-semibold">Departure (Karachi time)</legend>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="radio"
              name="departure"
              checked={settings.departure === null}
              onChange={() => {
                onChange({ departure: null });
              }}
            />
            Leave now
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="radio"
              name="departure"
              checked={settings.departure !== null}
              onChange={() => {
                onChange({ departure: toKarachiLocal(new Date()) });
              }}
            />
            Choose a time
          </label>
        </div>
        {settings.departure !== null && (
          <input
            type="datetime-local"
            aria-label="Departure date and time in Karachi"
            className="field mt-2"
            value={settings.departure}
            required
            onChange={(event) => {
              // An incomplete entry is empty; keep the last complete time.
              if (event.target.value) onChange({ departure: event.target.value.slice(0, 16) });
            }}
          />
        )}
      </fieldset>

      <div className="flex gap-2">
        <Button type="submit" className="h-11 flex-1 text-base font-bold" disabled={!canRun}>
          <Navigation aria-hidden />
          {running === 'single' ? 'Searching...' : 'Find route'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 flex-1 text-base font-bold"
          disabled={!canRun}
          onClick={() => {
            onRun('compare');
          }}
        >
          <GitCompareArrows aria-hidden />
          {running === 'compare' ? 'Comparing...' : 'Compare all'}
        </Button>
      </div>
    </form>
  );
}
