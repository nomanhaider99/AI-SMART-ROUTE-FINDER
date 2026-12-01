/**
 * Map colours. Congestion is an ordered scale: checked with the dataviz palette
 * validator in ordinal mode (steady lightness steps) for each theme. Line width
 * also grows with congestion, so colour is never the only signal.
 */
import type { CongestionLevel } from '@trf/shared';

export interface MapPalette {
  congestion: Record<CongestionLevel, string>;
  closed: string;
  closedGap: string;
  route: string;
  routeCasing: string;
  explored: string;
  frontier: string;
  selected: string;
}

export const MAP_PALETTES: Record<'light' | 'dark', MapPalette> = {
  light: {
    congestion: {
      free: '#5f9c7a',
      light: '#d49a00',
      moderate: '#d4600a',
      heavy: '#bb2323',
      standstill: '#6e0f3c',
    },
    closed: '#101418',
    closedGap: '#ffffff',
    route: '#4a2fd6',
    routeCasing: '#ffffff',
    explored: 'rgba(74, 47, 214, 0.55)',
    frontier: '#f5a300',
    selected: '#00a3c4',
  },
  dark: {
    congestion: {
      free: '#4d7d66',
      light: '#85660f',
      moderate: '#c76a10',
      heavy: '#f4685f',
      standstill: '#ffb8d4',
    },
    closed: '#ffffff',
    closedGap: '#101418',
    route: '#a795ff',
    routeCasing: '#0b1720',
    explored: 'rgba(167, 149, 255, 0.6)',
    frontier: '#ffd23f',
    selected: '#3ee0ff',
  },
};

export const CONGESTION_WEIGHTS: Record<CongestionLevel, number> = {
  free: 2,
  light: 3,
  moderate: 3.5,
  heavy: 4.5,
  standstill: 5.5,
};
