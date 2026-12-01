'use client';

/** Reporting a closure or other problem on a road, and the list of current ones. */
import { INCIDENT_TYPES, type IncidentDto, type IncidentType, type TrafficEdge } from '@trf/shared';
import { Construction } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/auth-context';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const TYPE_LABELS: Record<IncidentType, string> = {
  closure: 'Road closed',
  accident: 'Accident (slow)',
  roadwork: 'Roadwork (slow)',
};

const DURATIONS = [
  { minutes: 30, label: '30 minutes' },
  { minutes: 120, label: '2 hours' },
  { minutes: 480, label: '8 hours' },
  { minutes: 1440, label: '1 day' },
] as const;

export type ReportStage =
  | { step: 'idle' }
  | { step: 'picking' }
  | { step: 'finding' }
  | { step: 'chosen'; road: TrafficEdge };

function ReportForm({
  road,
  onCancel,
  onReported,
}: {
  road: TrafficEdge;
  onCancel: () => void;
  onReported: (type: IncidentType, endsAt: string) => void;
}) {
  const [type, setType] = useState<IncidentType>('closure');
  const [minutes, setMinutes] = useState<number>(120);
  const [bothDirections, setBothDirections] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const { incident } = await api.reportIncident({
        edgeId: road.edgeId,
        type,
        bothDirections: !road.oneWay && bothDirections,
        endsAt: new Date(Date.now() + minutes * 60_000).toISOString(),
      });
      onReported(incident.type, incident.endsAt);
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-3 rounded-md border bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p>
        <strong data-testid="chosen-road">{road.name ?? 'Unnamed road'}</strong>
        <span className="block text-sm text-muted-foreground">
          Highlighted on the map. Segment {road.edgeId}
          {road.oneWay ? ', one-way' : ''}
        </span>
      </p>
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">What is happening?</legend>
        {INCIDENT_TYPES.map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="incident-type"
              checked={type === value}
              onChange={() => {
                setType(value);
              }}
            />
            {TYPE_LABELS[value]}
          </label>
        ))}
      </fieldset>
      <label className="block text-sm font-semibold">
        For how long, from now
        <select
          className="field mt-1 font-normal"
          value={minutes}
          onChange={(event) => {
            setMinutes(Number(event.target.value));
          }}
        >
          {DURATIONS.map((duration) => (
            <option key={duration.minutes} value={duration.minutes}>
              {duration.label}
            </option>
          ))}
        </select>
      </label>
      {!road.oneWay && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={bothDirections}
            onCheckedChange={(checked) => {
              setBothDirections(checked === true);
            }}
          />
          Both directions
        </label>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" className="h-10 flex-1 font-bold" disabled={busy}>
          {busy ? 'Reporting...' : type === 'closure' ? 'Block this road' : 'Report'}
        </Button>
        <Button type="button" variant="outline" className="h-10" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function IncidentList({
  incidents,
  loadedAt,
  onResolved,
}: {
  incidents: IncidentDto[];
  loadedAt: number;
  onResolved: () => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<number>();
  if (incidents.length === 0) {
    return <p className="text-sm text-muted-foreground">No road problems are reported now.</p>;
  }
  return (
    <>
      <ul className="divide-y" aria-label="Reported road problems">
        {incidents.map((incident) => (
          <li key={incident.id} className="flex items-start justify-between gap-3 py-2 text-sm">
            <span>
              <strong>{TYPE_LABELS[incident.type]}</strong>: {incident.roadName ?? 'unnamed road'}
              <span className="block text-muted-foreground">
                {Date.parse(incident.startsAt) > loadedAt + 60_000
                  ? `From ${formatDateTime(incident.startsAt)} `
                  : ''}
                Until {formatDateTime(incident.endsAt)}
                {incident.mine ? ', reported by you' : ''}
              </span>
            </span>
            {incident.canResolve && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy === incident.id}
                aria-label={`Resolve: ${TYPE_LABELS[incident.type]} on ${incident.roadName ?? 'unnamed road'}`}
                onClick={() => {
                  setBusy(incident.id);
                  setError(undefined);
                  api.resolveIncident(incident.id).then(
                    () => {
                      setBusy(undefined);
                      onResolved();
                    },
                    (failure: unknown) => {
                      setBusy(undefined);
                      setError(errorMessage(failure));
                    },
                  );
                }}
              >
                Resolve
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && <Notice kind="error">{error}</Notice>}
    </>
  );
}

export function RoadReports({
  stage,
  error,
  incidents,
  loadedAt,
  loginHref,
  onStart,
  onPickCentre,
  onCancel,
  onReported,
  onResolved,
}: {
  stage: ReportStage;
  error: string | undefined;
  incidents: IncidentDto[];
  loadedAt: number;
  /** Where "log in" leads, keeping the current trip. */
  loginHref: string;
  onStart: () => void;
  onPickCentre: () => void;
  onCancel: () => void;
  onReported: (type: IncidentType, endsAt: string) => void;
  onResolved: () => void;
}) {
  const { user } = useAuth();
  return (
    <div className="space-y-3">
      {!user ? (
        <p className="text-sm">
          <Link className="font-semibold text-primary underline" href={loginHref}>
            Log in
          </Link>{' '}
          to report a closed road. Routes update for everyone.
        </p>
      ) : stage.step === 'idle' ? (
        <Button variant="outline" className="h-10 w-full font-bold" onClick={onStart}>
          <Construction aria-hidden />
          Report a road problem
        </Button>
      ) : stage.step === 'chosen' ? (
        <ReportForm
          key={stage.road.edgeId}
          road={stage.road}
          onCancel={onCancel}
          onReported={onReported}
        />
      ) : (
        <Notice>
          <p>
            {stage.step === 'finding'
              ? 'Looking for the road...'
              : 'Click the road on the map. With a keyboard, move the map with the arrow keys and use the centre.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={onPickCentre} disabled={stage.step === 'finding'}>
              Pick the road at the map centre
            </Button>
            <Button size="sm" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </Notice>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <IncidentList incidents={incidents} loadedAt={loadedAt} onResolved={onResolved} />
    </div>
  );
}
