'use client';

/** Data the map shows alongside the route: traffic in view and road problems. */
import type { IncidentDto, TrafficResponse } from '@trf/shared';
import { useEffect, useState } from 'react';
import type { ViewState } from '@/components/map/map-view';
import { api, errorMessage } from '@/lib/api';

const DEBOUNCE_MS = 300;
const LIVE_REFRESH_MS = 60_000;

/** Increases every minute, so live data is fetched again. */
export function useMinuteTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((value) => value + 1);
    }, LIVE_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return tick;
}

export function useTraffic(
  enabled: boolean,
  view: ViewState | undefined,
  departureTime: string | undefined,
  version: number,
) {
  const [traffic, setTraffic] = useState<TrafficResponse>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!enabled || !view) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .traffic(view.bounds, { time: departureTime, limit: 3000, signal: controller.signal })
        .then(
          (response) => {
            setTraffic(response);
            setError(undefined);
          },
          (failure: unknown) => {
            if (!controller.signal.aborted) setError(errorMessage(failure));
          },
        );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, view, departureTime, version]);

  return { traffic: enabled ? traffic : undefined, error: enabled ? error : undefined };
}

export function useIncidents(version: number) {
  const [incidents, setIncidents] = useState<IncidentDto[]>([]);
  const [error, setError] = useState<string>();
  /** When the list was loaded: the "now" used to decide what is in force. */
  const [loadedAt, setLoadedAt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.incidents(controller.signal).then(
      (response) => {
        setIncidents(response.incidents);
        setLoadedAt(Date.now());
        setError(undefined);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      },
    );
    return () => {
      controller.abort();
    };
  }, [version]);

  return { incidents, loadedAt, error };
}
