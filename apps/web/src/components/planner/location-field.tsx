'use client';

/**
 * A search box for one end of the trip. Places (neighbourhoods, chowks, landmarks) and
 * street names are suggested while typing, from our own data. Pressing Enter without
 * choosing one also searches OpenStreetMap online. Follows the ARIA combobox pattern.
 */
import type { Place } from '@trf/shared';
import { Crosshair, LocateFixed, MousePointerClick } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface LocationFieldProps {
  which: 'start' | 'end';
  /** The chosen place, as shown in the box. */
  value: string;
  picking: boolean;
  busy: boolean;
  onSelect: (place: { lat: number; lng: number; label: string }) => void;
  onPickOnMap: () => void;
  onUseMapCentre: () => void;
}

export function LocationField({
  which,
  value,
  picking,
  busy,
  onSelect,
  onPickOnMap,
  onUseMapCentre,
}: LocationFieldProps) {
  const id = useId();
  const label = which === 'start' ? 'Start' : 'Destination';
  /** Text being typed; null while showing the chosen place. */
  const [draft, setDraft] = useState<string | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [active, setActive] = useState(-1);
  const [message, setMessage] = useState<string>();
  const landmarkSearch = useRef<AbortController>(undefined);

  const text = draft?.trim() ?? '';
  const open = draft !== null && (places.length > 0 || message !== undefined);

  useEffect(() => {
    if (text.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.suggestPlaces(text, controller.signal).then(
        (response) => {
          setPlaces(response.places);
          setActive(-1);
          setMessage(
            response.places.length === 0
              ? 'No match here. Press Enter to search online.'
              : undefined,
          );
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setMessage(errorMessage(error));
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  const close = () => {
    landmarkSearch.current?.abort();
    setDraft(null);
    setPlaces([]);
    setActive(-1);
    setMessage(undefined);
  };

  const choose = (place: Place) => {
    close();
    onSelect({ lat: place.lat, lng: place.lng, label: place.label });
  };

  const searchLandmarks = async () => {
    if (text.length < 2) return;
    landmarkSearch.current?.abort();
    const controller = new AbortController();
    landmarkSearch.current = controller;
    setMessage('Searching places...');
    try {
      const response = await api.searchPlaces(text, controller.signal);
      setPlaces((current) => {
        const known = new Set(current.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`));
        return [
          ...current,
          ...response.places.filter((p) => !known.has(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)),
        ];
      });
      setActive(-1);
      setMessage(response.places.length === 0 ? 'No more places found online.' : undefined);
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(
        error instanceof ApiRequestError && error.code === 'SEARCH_DISABLED'
          ? 'Only street search is available. Or click the map.'
          : errorMessage(error),
      );
    }
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-1.5">
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-option-${active}` : undefined}
          autoComplete="off"
          className="field min-w-0"
          placeholder="Street or place name"
          value={draft ?? (busy ? 'Finding the nearest road...' : value)}
          onChange={(event) => {
            setDraft(event.target.value);
            if (event.target.value.trim().length < 2) {
              setPlaces([]);
              setMessage(undefined);
            }
          }}
          onFocus={(event) => {
            event.target.select();
          }}
          onBlur={close}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setActive((current) =>
                places.length === 0
                  ? -1
                  : (Math.max(current, step > 0 ? -1 : 0) + step + places.length) % places.length,
              );
            } else if (event.key === 'Enter') {
              event.preventDefault();
              const place = places[active];
              if (place) choose(place);
              else void searchLandmarks();
            } else if (event.key === 'Escape') {
              close();
            }
          }}
        />
        <Button
          type="button"
          variant={picking ? 'default' : 'outline'}
          size="icon-lg"
          className="size-10"
          aria-pressed={picking}
          aria-label={`Pick ${label.toLowerCase()} on the map`}
          title="Pick on the map"
          onClick={onPickOnMap}
        >
          <MousePointerClick aria-hidden />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          className="size-10"
          aria-label={`Use the map centre as ${label.toLowerCase()}`}
          title="Use the map centre"
          onClick={onUseMapCentre}
        >
          {which === 'start' ? <LocateFixed aria-hidden /> : <Crosshair aria-hidden />}
        </Button>
      </div>

      {open && (
        <div
          className="absolute inset-x-0 z-30 mt-1 overflow-hidden rounded-md border bg-popover shadow-xl"
          // Keep focus in the input while clicking an option.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        >
          <ul id={`${id}-list`} role="listbox" aria-label={`${label} suggestions`}>
            {places.map((place, index) => (
              <li
                key={`${place.source}-${place.label}-${place.lat}-${place.lng}`}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={index === active}
                className={cn(
                  'cursor-pointer px-3 py-2 text-sm hover:bg-accent',
                  index === active && 'bg-accent text-accent-foreground',
                )}
                onClick={() => {
                  choose(place);
                }}
              >
                <span className="font-semibold">{place.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{place.detail}</span>
              </li>
            ))}
          </ul>
          <div className="border-t px-3 py-2 text-xs text-muted-foreground">
            <p aria-live="polite">{message ?? 'Press Enter to search online too.'}</p>
            {places.some((place) => place.source !== 'street') && (
              <p>Places © OpenStreetMap contributors</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
