'use client';

/** Usage statistics, traffic scenario controls and incident moderation. */
import {
  ALGORITHMS,
  DEFAULT_SCENARIO_MINUTES,
  ROUTE_MODES,
  TRAFFIC_SCENARIOS,
  type AdminIncident,
  type AdminStats,
  type RouteMode,
  type TrafficScenario,
  type TrafficScenarioResponse,
} from '@trf/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-context';
import { Loading, Notice } from '@/components/notice';
import { MetricBars } from '@/components/results/metric-bars';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import {
  ALGORITHM_NAMES,
  formatClock,
  formatCost,
  formatCount,
  formatDateTime,
  formatRuntime,
  MODE_NAMES,
  SCENARIO_NAMES,
} from '@/lib/format';
import { cn } from '@/lib/utils';

const SCENARIO_HELP: Record<TrafficScenario, string> = {
  normal: 'Follow the time of day.',
  rush_hour: 'Morning peak congestion, whatever the time.',
  major_event: 'Heavy traffic around a venue near the National Stadium.',
  night: 'Nearly empty roads.',
};

const TOTALS = [
  ['queries', 'Route searches'],
  ['queriesLast24h', 'In the last 24 hours'],
  ['comparisons', 'Comparisons of all five'],
  ['users', 'Accounts'],
  ['savedRoutes', 'Saved routes'],
  ['openIncidents', 'Open incidents'],
] as const;

interface Data {
  stats: AdminStats;
  incidents: AdminIncident[];
  traffic: TrafficScenarioResponse;
}

function Statistics({ stats }: { stats: AdminStats }) {
  const [mode, setMode] = useState<RouteMode>('fastest');
  const rows = stats.algorithms.filter((row) => row.mode === mode);
  const row = (algorithm: (typeof ALGORITHMS)[number]) =>
    rows.find((r) => r.algorithm === algorithm);

  return (
    <section aria-labelledby="usage-heading" className="space-y-4">
      <h2 id="usage-heading" className="text-2xl">
        Usage
      </h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {TOTALS.map(([key, label]) => (
          <div key={key} className="border-l-4 border-marking pl-3">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-extrabold tabular-nums" data-testid={`total-${key}`}>
              {formatCount(stats.totals[key])}
            </dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg">Algorithm averages</h3>
        <fieldset className="flex gap-3 text-sm">
          <legend className="sr-only">Route mode</legend>
          {ROUTE_MODES.map((value) => (
            <label key={value} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="stats-mode"
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                }}
              />
              {MODE_NAMES[value]}
            </label>
          ))}
        </fieldset>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No {mode} searches have been recorded yet.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm tabular-nums">
              <caption className="sr-only">
                Averages per algorithm for {mode} route searches
              </caption>
              <thead>
                <tr className="border-b text-right">
                  <th scope="col" className="p-2 text-left">
                    Algorithm
                  </th>
                  <th scope="col" className="p-2">
                    Runs
                  </th>
                  <th scope="col" className="p-2">
                    Found a route
                  </th>
                  <th scope="col" className="p-2">
                    Nodes expanded
                  </th>
                  <th scope="col" className="p-2">
                    Runtime
                  </th>
                  <th scope="col" className="p-2">
                    {mode === 'fastest' ? 'Travel time' : 'Length'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.algorithm} className="border-b text-right last:border-b-0">
                    <th scope="row" className="p-2 text-left">
                      {ALGORITHM_NAMES[r.algorithm]}
                    </th>
                    <td className="p-2">{formatCount(r.runs)}</td>
                    <td className="p-2">{formatCount(r.found)}</td>
                    <td className="p-2">{formatCount(r.avgNodesExpanded)}</td>
                    <td className="p-2">{formatRuntime(r.avgRuntimeMs)}</td>
                    <td className="p-2">
                      {r.avgCost === null ? 'none found' : formatCost(r.avgCost, mode)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <MetricBars
              title="Average nodes expanded"
              rows={ALGORITHMS.map((algorithm) => ({
                algorithm,
                value: row(algorithm)?.avgNodesExpanded ?? null,
              }))}
              format={formatCount}
              selected="astar"
            />
            <MetricBars
              title="Average runtime"
              rows={ALGORITHMS.map((algorithm) => ({
                algorithm,
                value: row(algorithm)?.avgRuntimeMs ?? null,
              }))}
              format={formatRuntime}
              selected="astar"
            />
          </div>
          <p className="text-sm text-muted-foreground">
            Averages cover different trips for different algorithms. For a fair comparison, use the
            comparisons of all five, or the experiment in the project report.
          </p>
        </>
      )}
    </section>
  );
}

function TrafficControls({
  traffic,
  onChange,
}: {
  traffic: TrafficScenarioResponse;
  onChange: (traffic: TrafficScenarioResponse) => void;
}) {
  const [minutes, setMinutes] = useState<number>(DEFAULT_SCENARIO_MINUTES);
  const [busy, setBusy] = useState<TrafficScenario>();
  const [error, setError] = useState<string>();

  const apply = async (scenario: TrafficScenario) => {
    setBusy(scenario);
    setError(undefined);
    try {
      onChange(await api.simulateTraffic({ scenario, durationMinutes: minutes }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section aria-labelledby="traffic-heading" className="space-y-3">
      <h2 id="traffic-heading" className="text-2xl">
        Traffic scenario
      </h2>
      <p role="status" data-testid="scenario-status">
        <strong>{SCENARIO_NAMES[traffic.scenario]}</strong>
        {traffic.until ? ` until ${formatClock(traffic.until)}` : ''}.{' '}
        {formatCount(traffic.congestedEdges)} of {formatCount(traffic.totalEdges)} road segments are
        congested.
      </p>
      <p className="text-sm text-muted-foreground">
        A scenario changes live traffic for everyone: trips leaving within 15 minutes of now.
        Forecasts for other times are not affected.
      </p>
      <label className="block max-w-xs text-sm font-semibold">
        Keep a forced scenario for
        <select
          className="field mt-1 font-normal"
          value={minutes}
          onChange={(event) => {
            setMinutes(Number(event.target.value));
          }}
        >
          {[5, 30, 60, 120, 240].map((value) => (
            <option key={value} value={value}>
              {value} minutes
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        {TRAFFIC_SCENARIOS.map((scenario) => (
          <Button
            key={scenario}
            variant={traffic.scenario === scenario ? 'default' : 'outline'}
            className="h-auto flex-col items-start py-2 text-left whitespace-normal"
            aria-pressed={traffic.scenario === scenario}
            disabled={busy !== undefined}
            onClick={() => void apply(scenario)}
          >
            <span className="font-bold">
              {busy === scenario ? 'Applying...' : SCENARIO_NAMES[scenario]}
            </span>
            <span className="text-xs font-normal opacity-90">{SCENARIO_HELP[scenario]}</span>
          </Button>
        ))}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </section>
  );
}

function Moderation({
  incidents,
  onResolved,
}: {
  incidents: AdminIncident[];
  onResolved: () => void;
}) {
  const [busy, setBusy] = useState<number>();
  const [error, setError] = useState<string>();

  const resolve = async (id: number) => {
    setBusy(id);
    setError(undefined);
    try {
      await api.resolveIncident(id);
      onResolved();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section aria-labelledby="incidents-heading" className="space-y-3">
      <h2 id="incidents-heading" className="text-2xl">
        Incident moderation
      </h2>
      {error && <Notice kind="error">{error}</Notice>}
      {incidents.length === 0 ? (
        <p className="text-muted-foreground">Nobody has reported a road problem yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Reported incidents, newest first</caption>
            <thead>
              <tr className="border-b text-left">
                {['Road', 'Type', 'Reported by', 'Until', 'Status'].map((heading) => (
                  <th key={heading} scope="col" className="p-2">
                    {heading}
                  </th>
                ))}
                <th scope="col" className="p-2">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {incidents.map((incident) => (
                <tr key={incident.id} className="border-b last:border-b-0">
                  <th scope="row" className="p-2 text-left font-semibold">
                    {incident.roadName ?? 'Unnamed road'}
                    <span className="block text-xs font-normal text-muted-foreground">
                      Segment {incident.edgeId}
                      {incident.bothDirections ? ', both directions' : ''}
                    </span>
                  </th>
                  <td className="p-2 capitalize">{incident.type}</td>
                  <td className="p-2 break-all">{incident.reporterEmail ?? 'Deleted account'}</td>
                  <td className="p-2">{formatDateTime(incident.endsAt)}</td>
                  <td className={cn('p-2 capitalize', incident.status === 'open' && 'font-bold')}>
                    {incident.status}
                  </td>
                  <td className="p-2 text-right">
                    {incident.status === 'open' && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy === incident.id}
                        aria-label={`Resolve the ${incident.type} on ${incident.roadName ?? 'unnamed road'}`}
                        onClick={() => void resolve(incident.id)}
                      >
                        Resolve
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AdminDashboard() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    Promise.all([
      api.adminStats(controller.signal),
      api.adminIncidents(controller.signal),
      api.adminTraffic(controller.signal),
    ]).then(
      ([stats, { incidents }, traffic]) => {
        setData({ stats, incidents, traffic });
        setError(undefined);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      },
    );
    return () => {
      controller.abort();
    };
  }, [isAdmin, version]);

  // The API enforces the role; this only explains what the visitor is seeing.
  if (user === undefined) return <Loading label="Checking your session..." />;
  if (!isAdmin) {
    return (
      <Notice kind="error">
        This page is for administrators.{' '}
        {user === null && (
          <Link className="font-semibold underline" href="/login?next=/admin">
            Log in as an admin
          </Link>
        )}
      </Notice>
    );
  }
  if (!data) {
    return error ? <Notice kind="error">{error}</Notice> : <Loading label="Loading..." />;
  }

  return (
    <div className="space-y-10">
      {error && <Notice kind="error">{error}</Notice>}
      <Button variant="outline" onClick={reload}>
        Refresh figures
      </Button>
      <Statistics stats={data.stats} />
      <TrafficControls
        traffic={data.traffic}
        onChange={(traffic) => {
          setData((current) => (current ? { ...current, traffic } : current));
        }}
      />
      <Moderation incidents={data.incidents} onResolved={reload} />
    </div>
  );
}
