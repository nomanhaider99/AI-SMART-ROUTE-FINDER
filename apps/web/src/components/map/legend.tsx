'use client';

import { CONGESTION_LEVELS, type TrafficResponse } from '@trf/shared';
import { useTheme } from 'next-themes';
import { useState, useSyncExternalStore } from 'react';
import { Switch } from '@/components/ui/switch';
import { CONGESTION_NAMES, formatClock, SCENARIO_NAMES } from '@/lib/format';
import { CONGESTION_WEIGHTS, MAP_PALETTES } from './palette';

const WIDE = '(min-width: 640px)';

/** On small screens the key starts closed, so it does not cover the map. */
function useWideScreen(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', onChange);
      return () => {
        query.removeEventListener('change', onChange);
      };
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

export function TrafficLegend({
  enabled,
  onToggle,
  traffic,
  error,
}: {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  traffic: TrafficResponse | undefined;
  error: string | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const palette = MAP_PALETTES[resolvedTheme === 'dark' ? 'dark' : 'light'];
  const wide = useWideScreen();
  const [chosen, setShowKey] = useState<boolean>();
  const showKey = chosen ?? wide;

  return (
    <div className="w-32 rounded-lg border bg-card/95 p-2.5 text-sm shadow-lg sm:w-44">
      <label className="flex items-center justify-between gap-2 font-bold">
        Traffic
        <Switch checked={enabled} onCheckedChange={onToggle} aria-label="Show traffic" />
      </label>
      {enabled && (
        <>
          <button
            type="button"
            className="mt-1 text-xs text-primary underline underline-offset-2"
            aria-expanded={showKey}
            onClick={() => {
              setShowKey(!showKey);
            }}
          >
            {showKey ? 'Hide key' : 'Show key'}
          </button>
          {showKey && (
            <ul className="mt-1 space-y-0.5" aria-label="Traffic colour key">
              {CONGESTION_LEVELS.map((level) => (
                <li key={level} className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="inline-block w-6 rounded-full"
                    style={{
                      height: CONGESTION_WEIGHTS[level],
                      background: palette.congestion[level],
                    }}
                  />
                  {CONGESTION_NAMES[level]}
                </li>
              ))}
              <li className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-block h-1.5 w-6"
                  style={{
                    background: `repeating-linear-gradient(90deg, ${palette.closed} 0 5px, ${palette.closedGap} 5px 9px)`,
                  }}
                />
                Closed
              </li>
              <li className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-block w-6 border-t-4 border-dotted"
                  style={{ borderColor: palette.frontier }}
                />
                Incident
              </li>
            </ul>
          )}
          {traffic?.scenario && (
            <p className="mt-1.5 rounded bg-marking px-1.5 py-1 text-xs font-bold text-marking-foreground">
              Simulated: {SCENARIO_NAMES[traffic.scenario].toLowerCase()}
            </p>
          )}
          <p
            className={`mt-1.5 text-xs leading-snug text-muted-foreground ${showKey || error ? '' : 'sr-only'}`}
            aria-live="polite"
          >
            {error ??
              (traffic
                ? `${traffic.source === 'live' ? 'Live' : 'Forecast'} for ${formatClock(traffic.time)}.${
                    traffic.truncated ? ' Zoom in to see side streets.' : ''
                  }`
                : 'Loading traffic...')}
          </p>
        </>
      )}
    </div>
  );
}
