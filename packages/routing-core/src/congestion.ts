/** Congestion levels and their travel-time multipliers (PLAN.md section 4). */

export type CongestionLevelName = 'free' | 'light' | 'moderate' | 'heavy' | 'standstill';

export const CONGESTION_MULTIPLIERS: Readonly<Record<CongestionLevelName, number>> = {
  free: 1,
  light: 1.3,
  moderate: 1.8,
  heavy: 2.6,
  standstill: 4,
};

const ASCENDING: readonly CongestionLevelName[] = [
  'free',
  'light',
  'moderate',
  'heavy',
  'standstill',
];

/** The level whose multiplier is nearest to an estimated slowdown. */
export function levelForSlowdown(slowdown: number): CongestionLevelName {
  let best: CongestionLevelName = 'free';
  for (const level of ASCENDING) {
    const midpoint = (CONGESTION_MULTIPLIERS[best] + CONGESTION_MULTIPLIERS[level]) / 2;
    if (slowdown >= midpoint) best = level;
  }
  return best;
}
