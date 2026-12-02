'use client';

/**
 * The Leaflet map. It only draws what it is given and reports clicks, drags and
 * view changes; the planner holds the state. Loaded without server rendering,
 * because Leaflet needs a browser.
 */
import 'leaflet/dist/leaflet.css';
import type { LatLngInput, TrafficEdge } from '@trf/shared';
import L from 'leaflet';
import { useTheme } from 'next-themes';
import { useEffect, useMemo, useRef } from 'react';
import { MapContainer, Marker, Polyline, useMap, useMapEvents } from 'react-leaflet';
import type { Playback } from '@/lib/playback';
import { mergeDirections } from '@/lib/roads';
import { BasemapLayer } from './basemap-layer';
import { ExplorationLayer } from './exploration-layer';
import { CONGESTION_WEIGHTS, MAP_PALETTES, type MapPalette } from './palette';

/** Central Karachi. */
const INITIAL_CENTRE: [number, number] = [24.866, 67.045];
const INITIAL_ZOOM = 13;

export interface ViewState {
  bounds: { west: number; south: number; east: number; north: number };
  zoom: number;
  centre: LatLngInput;
}

export interface Exploration {
  coordinates: [number, number][];
  playback: Playback;
}

export interface MapViewProps {
  start: LatLngInput | undefined;
  end: LatLngInput | undefined;
  route: [number, number][];
  traffic: TrafficEdge[];
  closures: [number, number][][];
  slowdowns: [number, number][][];
  selectedRoad: [number, number][] | undefined;
  exploration: Exploration | undefined;
  /** Change this to zoom to the route (or the search) once. */
  fitRequest: { id: number; points: [number, number][] } | undefined;
  picking: boolean;
  onMapClick: (point: LatLngInput) => void;
  onDragMarker: (which: 'start' | 'end', point: LatLngInput) => void;
  onViewChange: (view: ViewState) => void;
}

const pinIcon = (kind: 'start' | 'end') =>
  L.divIcon({
    className: '',
    html: `<span class="pin pin-${kind}">${kind === 'start' ? 'A' : 'B'}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });

function Events({
  onMapClick,
  onViewChange,
  picking,
}: Pick<MapViewProps, 'onMapClick' | 'onViewChange' | 'picking'>) {
  const map = useMap();
  const report = () => {
    const bounds = map.getBounds();
    const centre = map.getCenter();
    onViewChange({
      bounds: {
        west: Math.max(-180, bounds.getWest()),
        south: Math.max(-90, bounds.getSouth()),
        east: Math.min(180, bounds.getEast()),
        north: Math.min(90, bounds.getNorth()),
      },
      zoom: map.getZoom(),
      centre: { lat: centre.lat, lng: centre.lng },
    });
  };
  useMapEvents({
    click: (event) => {
      onMapClick({ lat: event.latlng.lat, lng: event.latlng.lng });
    },
    moveend: report,
  });
  const reported = useRef(false);
  useEffect(() => {
    if (!reported.current) {
      reported.current = true;
      report();
    }
    // The container can change size after the first layout (mobile, panels).
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => {
      observer.disconnect();
    };
  });
  useEffect(() => {
    map.getContainer().classList.toggle('picking', picking);
  }, [map, picking]);
  return null;
}

/** Thousands of road segments are drawn on one canvas, not as separate DOM nodes. */
function TrafficLayer({
  traffic,
  palette,
}: Pick<MapViewProps, 'traffic'> & { palette: MapPalette }) {
  const map = useMap();
  const roads = useMemo(() => mergeDirections(traffic), [traffic]);

  useEffect(() => {
    const pane = map.getPane('roads') ?? map.createPane('roads');
    pane.style.zIndex = '390';
    pane.style.pointerEvents = 'none';
    const renderer = L.canvas({ pane: 'roads', padding: 0.2 });
    const group = L.layerGroup().addTo(map);

    // Free roads first, so congested ones are drawn on top of them.
    for (const road of [...roads].sort(
      (a, b) => CONGESTION_WEIGHTS[a.level] - CONGESTION_WEIGHTS[b.level],
    )) {
      L.polyline(road.geometry, {
        renderer,
        interactive: false,
        color: palette.congestion[road.level],
        weight: CONGESTION_WEIGHTS[road.level],
        opacity: road.level === 'free' ? 0.65 : 0.9,
      }).addTo(group);
    }
    return () => {
      group.remove();
      renderer.remove();
    };
  }, [map, roads, palette]);

  return null;
}

const SIGNS = {
  closure: { title: 'Road closed', className: 'road-closed' },
  slowdown: { title: 'Incident: slow traffic', className: 'road-slow' },
} as const;

/**
 * Road problems sit above the route, each with a sign at its middle: a closed
 * segment can be only a few metres long, too small to notice as a line alone.
 */
function IncidentLayer({
  closures,
  slowdowns,
  palette,
}: Pick<MapViewProps, 'closures' | 'slowdowns'> & { palette: MapPalette }) {
  const map = useMap();
  useEffect(() => {
    const pane = map.getPane('incidents') ?? map.createPane('incidents');
    pane.style.zIndex = '430';
    pane.style.pointerEvents = 'none';
    const group = L.layerGroup().addTo(map);
    const line = (points: [number, number][], options: L.PolylineOptions) =>
      L.polyline(points, { pane: 'incidents', interactive: false, ...options }).addTo(group);
    const sign = (points: [number, number][], kind: keyof typeof SIGNS) => {
      const middle = L.polyline(points);
      const [first] = points;
      if (!first) return;
      // The middle of the segment's extent is close enough for a sign.
      L.marker(middle.getBounds().getCenter(), {
        icon: L.divIcon({
          className: '',
          html: `<span class="${SIGNS[kind].className}"></span>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
        title: SIGNS[kind].title,
        alt: SIGNS[kind].title,
        keyboard: false,
        interactive: false,
      }).addTo(group);
    };

    for (const points of slowdowns) {
      line(points, { color: palette.frontier, weight: 7, dashArray: '2 9', opacity: 1 });
      sign(points, 'slowdown');
    }
    for (const points of closures) {
      line(points, { color: palette.closed, weight: 8, lineCap: 'butt' });
      line(points, { color: palette.closedGap, weight: 4, dashArray: '7 7', lineCap: 'butt' });
      sign(points, 'closure');
    }
    return () => {
      group.remove();
    };
  }, [map, closures, slowdowns, palette]);
  return null;
}

function ExplorationOverlay({
  exploration,
  palette,
}: {
  exploration: Exploration;
  palette: MapPalette;
}) {
  const map = useMap();
  const layer = useRef<ExplorationLayer>(undefined);
  useEffect(() => {
    const added = new ExplorationLayer(exploration.coordinates, exploration.playback, {
      explored: palette.explored,
      frontier: palette.frontier,
    }).addTo(map);
    layer.current = added;
    return () => {
      added.remove();
      layer.current = undefined;
    };
    // Colours are updated below without restarting the layer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, exploration]);
  useEffect(() => {
    layer.current?.setColors({ explored: palette.explored, frontier: palette.frontier });
  }, [palette]);
  return null;
}

declare global {
  interface Window {
    /** The Leaflet map, for the browser tests, which need to find a place on screen. */
    __trfMap?: L.Map;
  }
}

/**
 * Exposes the map to the browser tests, and makes leaving the page safe. Leaflet times
 * the end of a zoom animation and, if the map was removed meanwhile (the user went to
 * another page within a quarter of a second), the timer throws. Clearing Leaflet's
 * "zoom animation running" flag makes that timer do nothing.
 */
function ExposeMap() {
  const map = useMap();
  useEffect(() => {
    window.__trfMap = map;
    return () => {
      delete window.__trfMap;
      (map as L.Map & { _animatingZoom?: boolean })._animatingZoom = false;
    };
  }, [map]);
  return null;
}

function FitToRequest({ request }: { request: MapViewProps['fitRequest'] }) {
  const map = useMap();
  useEffect(() => {
    if (request && request.points.length > 0) {
      map.fitBounds(L.latLngBounds(request.points), { padding: [48, 48], maxZoom: 16 });
    }
  }, [map, request]);
  return null;
}

export default function MapView(props: MapViewProps) {
  const { resolvedTheme } = useTheme();
  const palette = MAP_PALETTES[resolvedTheme === 'dark' ? 'dark' : 'light'];
  const icons = useMemo(() => ({ start: pinIcon('start'), end: pinIcon('end') }), []);

  return (
    <MapContainer center={INITIAL_CENTRE} zoom={INITIAL_ZOOM} className="h-full w-full" keyboard>
      <BasemapLayer />
      <ExposeMap />
      <Events
        onMapClick={props.onMapClick}
        onViewChange={props.onViewChange}
        picking={props.picking}
      />
      {/* Hidden during the animation, so the explored nodes are easy to see. */}
      <TrafficLayer traffic={props.exploration ? [] : props.traffic} palette={palette} />
      <IncidentLayer closures={props.closures} slowdowns={props.slowdowns} palette={palette} />
      {props.route.length > 1 && (
        <>
          <Polyline
            positions={props.route}
            pathOptions={{ color: palette.routeCasing, weight: 10, opacity: 0.95 }}
            interactive={false}
          />
          <Polyline
            positions={props.route}
            pathOptions={{ color: palette.route, weight: 5.5 }}
            // Only applied when the line is created, so it cannot go in pathOptions.
            className="route-line"
            interactive={false}
          />
        </>
      )}
      {props.selectedRoad && (
        <Polyline
          positions={props.selectedRoad}
          pathOptions={{ color: palette.selected, weight: 11, opacity: 0.85 }}
          interactive={false}
        />
      )}
      {props.exploration && (
        <ExplorationOverlay exploration={props.exploration} palette={palette} />
      )}
      {(['start', 'end'] as const).map((which) => {
        const point = props[which];
        return (
          point && (
            <Marker
              key={which}
              position={[point.lat, point.lng]}
              icon={icons[which]}
              draggable
              keyboard
              title={which === 'start' ? 'Start (drag to move)' : 'Destination (drag to move)'}
              alt={which === 'start' ? 'Start marker' : 'Destination marker'}
              eventHandlers={{
                dragend: (event) => {
                  const { lat, lng } = (event.target as L.Marker).getLatLng();
                  props.onDragMarker(which, { lat, lng });
                },
              }}
            />
          )
        );
      })}
      <FitToRequest request={props.fitRequest} />
    </MapContainer>
  );
}
