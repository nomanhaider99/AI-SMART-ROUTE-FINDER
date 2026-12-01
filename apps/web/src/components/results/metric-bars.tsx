/**
 * One measure across the five algorithms, as horizontal bars. Emphasis form: the
 * algorithm shown on the map is in the accent colour and the rest are grey. Each
 * measure has its own chart and axis; every bar is labelled with its value.
 */
import type { Algorithm } from '@trf/shared';
import { ALGORITHM_NAMES } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface MetricRow {
  algorithm: Algorithm;
  /** Null when the algorithm found no route. */
  value: number | null;
}

export function MetricBars({
  title,
  rows,
  format,
  selected,
}: {
  title: string;
  rows: MetricRow[];
  format: (value: number) => string;
  selected: Algorithm;
}) {
  const values = rows.flatMap((row) => row.value ?? []);
  const max = Math.max(...values, 0);
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;

  return (
    <figure>
      <figcaption className="text-sm font-bold">{title}</figcaption>
      <ul className="mt-1.5 space-y-1">
        {rows.map(({ algorithm, value }) => (
          <li
            key={algorithm}
            className="grid grid-cols-[3.5rem_1fr] items-center gap-2 rounded-sm text-sm hover:bg-muted"
            title={`${ALGORITHM_NAMES[algorithm]}: ${value === null ? 'no route' : format(value)}`}
          >
            <span className={cn(algorithm === selected && 'font-bold')}>
              {ALGORITHM_NAMES[algorithm]}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="relative h-3.5 flex-1">
                {value !== null && (
                  <span
                    aria-hidden
                    className={cn(
                      'absolute inset-y-0 left-0 rounded-r-[4px]',
                      algorithm === selected ? 'bg-primary' : 'bg-input/60',
                    )}
                    style={{ width: `max(2px, ${max > 0 ? (100 * value) / max : 0}%)` }}
                  />
                )}
              </span>
              <span className="w-20 shrink-0 text-right tabular-nums">
                {value === null ? 'no route' : format(value)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {median > 0 && max > 8 * median && (
        <p className="mt-1 text-xs text-muted-foreground">
          One value is far larger than the others, so their bars are short.
        </p>
      )}
    </figure>
  );
}
