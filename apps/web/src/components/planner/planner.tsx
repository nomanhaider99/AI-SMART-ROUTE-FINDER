'use client';

/** The map page: holds the trip and results, and connects the panels to the map. */
import type { Algorithm, IncidentType, LatLngInput, SnappedPoint } from '@trf/shared';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/components/auth-context';
import { TrafficLegend } from '@/components/map/legend';
import type { Exploration, MapViewProps, ViewState } from '@/components/map/map-view';
import { Loading, Notice } from '@/components/notice';
import { ProblemFormulation } from '@/components/problem/problem-formulation';
import { ResultPanel, type RouteRun } from '@/components/results/result-panel';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { ALGORITHM_NAMES, formatDateTime, karachiToIso } from '@/lib/format';
import { Playback } from '@/lib/playback';
import { nearestRoad } from '@/lib/roads';
import { parseTrip, tripToQuery } from '@/lib/trip';
import { rememberTrip } from '@/lib/last-trip';
import { LocationField } from './location-field';
import { RoadReports, type ReportStage } from './road-reports';
import { SaveRouteForm } from './save-route-form';
import { SearchPlayer } from './search-player';
import { TripForm, type TripSettings } from './trip-form';
import { useIncidents, useMinuteTick, useTraffic } from './use-map-data';

const MapView = dynamic(() => import('@/components/map/map-view'), {
  ssr: false,
  loading: () => (
    <div className="grid h-full place-items-center">
      <Loading label="Loading the map..." />
    </div>
  ),
});

type End = 'start' | 'end';
type Stop = SnappedPoint & { label: string };
type Stops = Partial<Record<End, Stop>>;
type PickTarget = End | undefined;

const CLOCK_SKEW_MS = 60_000;
/** How near a click must be to a road to report it. */
const PICK_RADIUS_M = 60;
const PICK_BOX_DEGREES = 0.0015;

const departureIso = (departure: string | null) =>
  departure === null ? undefined : karachiToIso(departure);

/** Everything a result depends on, apart from the two points. */
const signature = (settings: TripSettings, kind: RouteRun['kind']) =>
  [kind === 'single' ? settings.algorithm : 'all', settings.mode, settings.departure].join('|');

export function Planner() {
  const params = useSearchParams();
  const [initial] = useState(() => ({ trip: parseTrip(params), run: params.get('run') }));
  const { user } = useAuth();

  const [settings, setSettings] = useState<TripSettings>({
    algorithm: initial.trip.algorithm,
    mode: initial.trip.mode,
    departure: initial.trip.departure,
  });
  const [stops, setStops] = useState<Stops>({});
  const [snapping, setSnapping] = useState<Record<End, boolean>>({ start: false, end: false });
  const [pick, setPick] = useState<PickTarget>();
  const [pointError, setPointError] = useState<string>();

  const [run, setRun] = useState<(RouteRun & { signature: string }) | undefined>();
  const [selected, setSelected] = useState<Algorithm>(initial.trip.algorithm);
  const [running, setRunning] = useState<RouteRun['kind']>();
  const [routeError, setRouteError] = useState<string>();
  const [fitRequest, setFitRequest] = useState<MapViewProps['fitRequest']>();

  const [animation, setAnimation] = useState<
    (Exploration & { algorithm: Algorithm }) | 'loading'
  >();
  const [finishedAnimation, setFinishedAnimation] = useState(false);

  const [view, setView] = useState<ViewState>();
  const [trafficOn, setTrafficOn] = useState(true);
  const [version, setVersion] = useState(0);
  const [report, setReport] = useState<ReportStage>({ step: 'idle' });
  const [reportError, setReportError] = useState<string>();
  const [announcement, setAnnouncement] = useState<string>();

  const minute = useMinuteTick();
  const departureTime = departureIso(settings.departure);
  const { traffic, error: trafficError } = useTraffic(
    trafficOn,
    view,
    departureTime,
    version + (settings.departure === null ? minute : 0),
  );
  const { incidents, loadedAt, error: incidentError } = useIncidents(version + minute);

  // The latest values, for work that finishes after other changes have happened.
  const stopsRef = useRef<Stops>({});
  const settingsRef = useRef(settings);
  const runRef = useRef(run);
  useEffect(() => {
    settingsRef.current = settings;
    runRef.current = run;
  });

  const routeRequest = useRef<AbortController>(undefined);
  const traceRequest = useRef<AbortController>(undefined);
  const snapRequests = useRef<Partial<Record<End, AbortController>>>({});
  const resultsRef = useRef<HTMLDivElement>(null);

  const closeAnimation = useCallback(() => {
    traceRequest.current?.abort();
    setAnimation((current) => {
      if (typeof current === 'object') current.playback.dispose();
      return undefined;
    });
    setFinishedAnimation(false);
  }, []);

  const findRoutes = useCallback(
    async (kind: RouteRun['kind'], options: { fit: boolean }) => {
      const { start, end } = stopsRef.current;
      if (!start || !end) return;
      const trip = settingsRef.current;
      routeRequest.current?.abort();
      const controller = new AbortController();
      routeRequest.current = controller;
      closeAnimation();
      setRunning(kind);
      setRouteError(undefined);

      const iso = departureIso(trip.departure);
      const body = {
        start: { lat: start.lat, lng: start.lng },
        end: { lat: end.lat, lng: end.lng },
        mode: trip.mode,
        ...(iso ? { departureTime: iso } : {}),
      };
      try {
        let next: RouteRun;
        if (kind === 'single') {
          const response = await api.route(body, trip.algorithm, controller.signal);
          next = { ...response, kind, results: [response.result] };
        } else {
          next = { ...(await api.compare(body, controller.signal)), kind };
        }
        const shown =
          kind === 'single'
            ? trip.algorithm
            : // After a comparison, show A* unless the user was looking at another.
              runRef.current?.kind === 'compare'
              ? undefined
              : 'astar';
        setRun({ ...next, signature: signature(trip, kind) });
        if (shown) setSelected(shown);
        if (options.fit) {
          const path = next.results.find((r) => r.algorithm === (shown ?? 'astar'))?.geometry ?? [];
          setFitRequest((current) => ({ id: (current?.id ?? 0) + 1, points: path }));
          // On narrow screens the results are below the form.
          requestAnimationFrame(() => {
            resultsRef.current?.scrollIntoView({ block: 'nearest' });
          });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setRun(undefined);
        setRouteError(errorMessage(error));
      } finally {
        if (routeRequest.current === controller) setRunning(undefined);
      }
    },
    [closeAnimation],
  );

  /** Snaps a point to the road network, then updates any route already shown. */
  const placeStop = useCallback(
    async (which: End, point: LatLngInput, label: string, rerun = true) => {
      snapRequests.current[which]?.abort();
      const controller = new AbortController();
      snapRequests.current[which] = controller;
      setSnapping((current) => ({ ...current, [which]: true }));
      setPointError(undefined);
      try {
        const snapped = await api.nearest(point, controller.signal);
        const next = { ...stopsRef.current, [which]: { ...snapped, label } };
        stopsRef.current = next;
        setStops(next);
        closeAnimation();
        if (rerun && runRef.current) void findRoutes(runRef.current.kind, { fit: false });
      } catch (error) {
        if (controller.signal.aborted) return;
        setPointError(errorMessage(error));
        // Redraw the marker where it was.
        setStops({ ...stopsRef.current });
      } finally {
        if (snapRequests.current[which] === controller) {
          setSnapping((current) => ({ ...current, [which]: false }));
        }
      }
    },
    [closeAnimation, findRoutes],
  );

  // Open the trip described by the URL (shared link, saved route or history).
  useEffect(() => {
    const { from, to } = initial.trip;
    let cancelled = false;
    const load = async () => {
      await Promise.all([
        from ? placeStop('start', from, 'Chosen start', false) : undefined,
        to ? placeStop('end', to, 'Chosen destination', false) : undefined,
      ]);
      const { start, end } = stopsRef.current;
      if (cancelled || !start || !end) return;
      setFitRequest((current) => ({
        id: (current?.id ?? 0) + 1,
        points: [
          [start.lat, start.lng],
          [end.lat, end.lng],
        ],
      }));
      if (initial.run === 'single' || initial.run === 'compare') {
        await findRoutes(initial.run, { fit: true });
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [initial, placeStop, findRoutes]);

  // Keep the address bar describing the trip, so it can be shared or revisited.
  const tripQuery = tripToQuery({
    from: stops.start,
    to: stops.end,
    ...settings,
  });
  useEffect(() => {
    if (!stops.start && !stops.end) return;
    window.history.replaceState(null, '', `/map?${tripQuery}`);
  }, [tripQuery, stops]);
  const loginHref = `/login?next=${encodeURIComponent(`/map?${tripQuery}`)}`;

  const findRoadAt = async (point: LatLngInput) => {
    setReport({ step: 'finding' });
    setReportError(undefined);
    try {
      const nearby = await api.traffic(
        {
          west: point.lng - PICK_BOX_DEGREES,
          east: point.lng + PICK_BOX_DEGREES,
          south: point.lat - PICK_BOX_DEGREES,
          north: point.lat + PICK_BOX_DEGREES,
        },
        { limit: 3000 },
      );
      const road = nearestRoad(point, nearby.edges, PICK_RADIUS_M);
      if (road) {
        setReport({ step: 'chosen', road });
      } else {
        setReport({ step: 'picking' });
        setReportError('There is no road there. Zoom in and try closer to one.');
      }
    } catch (error) {
      setReport({ step: 'picking' });
      setReportError(errorMessage(error));
    }
  };

  const onMapClick = (point: LatLngInput) => {
    if (report.step === 'picking' || report.step === 'chosen') {
      void findRoadAt(point);
      return;
    }
    const current = stopsRef.current;
    const target = pick ?? (!current.start ? 'start' : !current.end ? 'end' : undefined);
    if (!target) return;
    setPick(undefined);
    void placeStop(target, point, 'Point on the map');
  };

  const refreshAfterIncident = () => {
    setVersion((value) => value + 1);
    if (runRef.current) void findRoutes(runRef.current.kind, { fit: false });
  };

  const onReported = (type: IncidentType, endsAt: string) => {
    setReport({ step: 'idle' });
    const outside =
      departureTime !== undefined &&
      (Date.parse(departureTime) >= Date.parse(endsAt) || Date.parse(departureTime) < Date.now());
    setAnnouncement(
      [
        type === 'closure' ? 'Road blocked.' : 'Report added.',
        runRef.current ? 'Your route has been recalculated.' : '',
        outside
          ? `It lasts from now until ${formatDateTime(endsAt)}, so it may not affect your chosen departure time.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
    refreshAfterIncident();
  };

  const animate = async () => {
    if (!run) return;
    closeAnimation();
    setAnimation('loading');
    const controller = new AbortController();
    traceRequest.current = controller;
    try {
      const trace = await api.trace(run.queryId, selected, controller.signal);
      const playback = new Playback(trace.coordinates.length);
      // The finished route is revealed once the search reaches the goal.
      playback.subscribe(() => {
        const state = playback.getState();
        setFinishedAnimation(state.shown >= state.total);
      });
      setAnimation({ algorithm: selected, coordinates: trace.coordinates, playback });
      setFitRequest((current) => ({ id: (current?.id ?? 0) + 1, points: trace.coordinates }));
      document.getElementById('map-region')?.scrollIntoView({ block: 'nearest' });
      // People who prefer less motion start the animation themselves.
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) playback.play();
    } catch (error) {
      if (controller.signal.aborted) return;
      setAnimation(undefined);
      setRouteError(errorMessage(error));
    }
  };

  const selectAlgorithm = (algorithm: Algorithm) => {
    closeAnimation();
    setSelected(algorithm);
  };

  const selectedResult = run?.results.find((r) => r.algorithm === selected) ?? run?.results[0];
  const exploration = typeof animation === 'object' ? animation : undefined;
  const outdated = run !== undefined && run.signature !== signature(settings, run.kind);

  useEffect(() => {
    rememberTrip({
      query: tripQuery,
      solution:
        selectedResult && !outdated
          ? {
              algorithm: selectedResult.algorithm,
              found: selectedResult.found,
              cost: selectedResult.cost,
              edges: selectedResult.pathEdgeIds.length,
            }
          : undefined,
    });
  }, [tripQuery, selectedResult, outdated]);

  // Road problems in force at the departure time are drawn on the map.
  const drawn = useMemo(() => {
    const at = departureTime ? Date.parse(departureTime) : undefined;
    const inForce = incidents.filter((incident) => {
      const time = at ?? loadedAt;
      // The server's clock may be slightly ahead of the browser's.
      return (
        Date.parse(incident.startsAt) <= time + CLOCK_SKEW_MS && time < Date.parse(incident.endsAt)
      );
    });
    return {
      closures: inForce.filter((i) => i.type === 'closure').map((i) => i.geometry),
      slowdowns: inForce.filter((i) => i.type !== 'closure').map((i) => i.geometry),
    };
  }, [incidents, loadedAt, departureTime]);

  const field = (which: End) => (
    <LocationField
      which={which}
      value={stops[which]?.label ?? ''}
      busy={snapping[which]}
      picking={pick === which}
      onSelect={(place) => void placeStop(which, place, place.label)}
      onPickOnMap={() => {
        setReport({ step: 'idle' });
        setPick(pick === which ? undefined : which);
        document.getElementById('map-region')?.scrollIntoView({ block: 'nearest' });
      }}
      onUseMapCentre={() => {
        if (view) void placeStop(which, view.centre, 'Map centre');
      }}
    />
  );

  const pickHint =
    report.step === 'picking'
      ? 'Click the road you want to report'
      : pick
        ? `Click the map to set the ${pick === 'start' ? 'start' : 'destination'}`
        : !stops.start
          ? 'Click the map to set your start'
          : !stops.end
            ? 'Now click your destination'
            : undefined;

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-3.6rem)] lg:flex-row">
      <h1 className="sr-only">Route planner</h1>

      <section
        id="map-region"
        aria-label="Map"
        className="relative isolate h-[62dvh] min-h-96 lg:order-2 lg:h-auto lg:flex-1"
      >
        <MapView
          start={stops.start}
          end={stops.end}
          route={
            outdated || (exploration && !finishedAnimation) ? [] : (selectedResult?.geometry ?? [])
          }
          traffic={traffic?.edges ?? []}
          closures={drawn.closures}
          slowdowns={drawn.slowdowns}
          selectedRoad={report.step === 'chosen' ? report.road.geometry : undefined}
          exploration={exploration}
          fitRequest={fitRequest}
          picking={pickHint !== undefined}
          onMapClick={onMapClick}
          onDragMarker={(which, point) => void placeStop(which, point, 'Point on the map')}
          onViewChange={setView}
        />
        <div className="absolute top-3 right-3 z-[1000]">
          <TrafficLegend
            enabled={trafficOn}
            onToggle={setTrafficOn}
            traffic={traffic}
            error={trafficError}
          />
        </div>
        {pickHint && !exploration && (
          <p className="pointer-events-none absolute bottom-8 left-1/2 z-[1000] w-max max-w-[90%] -translate-x-1/2 rounded-full bg-foreground px-4 py-1.5 text-center text-sm font-semibold text-background shadow-lg">
            {pickHint}
          </p>
        )}
        {exploration && (
          <div className="absolute right-3 bottom-8 left-3 z-[1000] mx-auto max-w-xl">
            <SearchPlayer
              algorithm={exploration.algorithm}
              playback={exploration.playback}
              onClose={closeAnimation}
            />
          </div>
        )}
      </section>

      <div className="border-r bg-background lg:order-1 lg:w-[27rem] lg:shrink-0 lg:overflow-y-auto">
        <section aria-label="Your trip" className="p-4">
          <TripForm
            fields={
              // A line joining the two stops, as on a transit map.
              <div className="relative space-y-3 pl-6">
                <span
                  aria-hidden
                  className="absolute top-9 bottom-5 left-[0.4rem] w-1 rounded bg-input/50"
                />
                <span
                  aria-hidden
                  className="absolute top-9 left-0 size-4 rounded-full border-[3px] border-foreground bg-marking"
                />
                <span
                  aria-hidden
                  className="absolute bottom-3 left-0 size-4 rounded-full border-[3px] border-foreground bg-sign"
                />
                {field('start')}
                {field('end')}
              </div>
            }
            settings={settings}
            onChange={(change) => {
              setSettings((current) => ({ ...current, ...change }));
            }}
            onSwap={() => {
              const next = { start: stopsRef.current.end, end: stopsRef.current.start };
              stopsRef.current = {
                ...(next.start ? { start: next.start } : {}),
                ...(next.end ? { end: next.end } : {}),
              };
              setStops(stopsRef.current);
              closeAnimation();
              setRun(undefined);
            }}
            canRun={
              Boolean(stops.start && stops.end) && !running && !snapping.start && !snapping.end
            }
            running={running}
            onRun={(kind) => void findRoutes(kind, { fit: true })}
          />
          {pointError && (
            <Notice kind="error" className="mt-3">
              {pointError}
            </Notice>
          )}
        </section>

        <div ref={resultsRef} className="scroll-mt-2">
          <div aria-live="polite" className="px-4">
            {announcement && (
              <Notice kind="success" className="mb-3">
                {announcement}
              </Notice>
            )}
            {running && <Loading label="Searching the road network..." />}
          </div>
          {routeError && (
            <div className="px-4 pb-3">
              <Notice kind="error">{routeError}</Notice>
            </div>
          )}

          {run && (
            <section aria-label="Results" className="space-y-4 border-t p-4">
              <h2 className="sr-only">Results</h2>
              {outdated && (
                <Notice>
                  You changed the settings, so these results are out of date.{' '}
                  <Button
                    size="sm"
                    className="mt-1"
                    onClick={() => void findRoutes(run.kind, { fit: false })}
                  >
                    {run.kind === 'single'
                      ? `Search again with ${ALGORITHM_NAMES[settings.algorithm]}`
                      : 'Compare again'}
                  </Button>
                </Notice>
              )}
              <div className={outdated ? 'opacity-60' : undefined}>
                <ResultPanel
                  run={run}
                  selected={selectedResult?.algorithm ?? selected}
                  onSelect={selectAlgorithm}
                  onAnimate={() => void animate()}
                  animating={animation === 'loading' ? 'loading' : animation ? 'open' : undefined}
                />
              </div>
              {stops.start && stops.end && selectedResult?.found && !outdated && (
                <SaveRouteForm
                  key={`${stops.start.nodeId}-${stops.end.nodeId}-${run.mode}-${user?.id}`}
                  start={stops.start}
                  end={stops.end}
                  algorithm={selectedResult.algorithm}
                  mode={run.mode}
                  suggestedName={`${stops.start.label} to ${stops.end.label}`}
                  loginHref={loginHref}
                />
              )}
            </section>
          )}
        </div>

        <section aria-labelledby="roads-heading" className="space-y-3 border-t p-4">
          <h2 id="roads-heading" className="text-lg">
            Road problems
          </h2>
          <RoadReports
            stage={report}
            error={reportError ?? incidentError}
            incidents={incidents}
            loadedAt={loadedAt}
            loginHref={loginHref}
            onStart={() => {
              setPick(undefined);
              setAnnouncement(undefined);
              closeAnimation();
              setReport({ step: 'picking' });
              document.getElementById('map-region')?.scrollIntoView({ block: 'nearest' });
            }}
            onPickCentre={() => {
              if (view) void findRoadAt(view.centre);
            }}
            onCancel={() => {
              setReport({ step: 'idle' });
              setReportError(undefined);
            }}
            onReported={onReported}
            onResolved={() => {
              setAnnouncement('Resolved. The road is open again.');
              refreshAfterIncident();
            }}
          />
        </section>

        <details className="group border-t p-4">
          <summary className="text-lg font-extrabold">Problem formulation</summary>
          <p className="mt-2 text-sm text-muted-foreground">
            The route finder as an AI search problem, filled in with your trip.{' '}
            <a className="font-semibold text-primary underline" href={`/problem?${tripQuery}`}>
              Open as a full page
            </a>
          </p>
          <ProblemFormulation
            problem={{
              start: stops.start,
              end: stops.end,
              mode: settings.mode,
              departureTime,
              version,
              solution:
                selectedResult && !outdated
                  ? {
                      algorithm: selectedResult.algorithm,
                      found: selectedResult.found,
                      cost: selectedResult.cost,
                      edges: selectedResult.pathEdgeIds.length,
                    }
                  : undefined,
            }}
          />
        </details>
      </div>
    </div>
  );
}
