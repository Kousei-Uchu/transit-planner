import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { decodePolyline, sliceShape, type Journey, type LatLon, type Leg } from '@transit/engine';
import { loadShapes } from '../lib/shapes';
import { fetchWalk, loadWalkRouter, walkKey, type VehicleMarker } from '@transit/app-core';
import { routeColor } from '@transit/app-core';

interface Props { journey: Journey | null; origin: LatLon | null; destination: LatLon | null; vehicles?: VehicleMarker[] }

const EMPTY = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;

export function MapView({ journey, origin, destination, vehicles = [] }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map>();
  const markers = useRef<maplibregl.Marker[]>([]);
  const labels = useRef<maplibregl.Marker[]>([]);
  const vehicleMarkers = useRef<maplibregl.Marker[]>([]);
  const fitted = useRef<unknown>(null);
  const [shapes, setShapes] = useState<Record<string, string> | null>(null);
  const [walks, setWalks] = useState<Map<string, LatLon[]>>(new Map());

  useEffect(() => { void loadShapes().then(setShapes); }, []);

  useEffect(() => {
    const abort = new AbortController();
    // The on-device walking graph (if the file is there) is loaded first, so no walk is sent to a remote router when it is available.
    void loadWalkRouter().then(() => {
      if (abort.signal.aborted) return;
      for (const leg of journey?.legs ?? []) {
        if (leg.kind !== 'walk') continue;
        const key = walkKey(leg.from, leg.to);
        void fetchWalk(leg.from, leg.to, abort.signal).then((path) => {
          if (path) setWalks((prev) => (prev.has(key) ? prev : new Map(prev).set(key, path)));
        });
      }
    });
    return () => abort.abort();
  }, [journey]);

  /** Where to draw a leg: the real route shape or walking path when we have one, else a line between stops. */
  const legPath = (leg: Leg): LatLon[] => {
    if (leg.kind === 'walk') return walks.get(walkKey(leg.from, leg.to)) ?? [leg.from, leg.to];
    const shape = shapes?.[String(leg.patternIndex)];
    return (shape ? sliceShape(decodePolyline(shape), leg.from, leg.to) : undefined) ?? leg.stops;
  };

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current,
      center: [151.2093, -33.8688],
      zoom: 10.5,
      style: {
        version: 8,
        sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
    });
    m.on('load', () => {
      m.addSource('journey', { type: 'geojson', data: EMPTY });
      m.addSource('stops', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'journey-casing', type: 'line', source: 'journey', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#111827', 'line-width': ['case', ['get', 'walk'], 5, 9] } });
      m.addLayer({ id: 'journey-line', type: 'line', source: 'journey', layout: { 'line-cap': ['case', ['get', 'walk'], 'butt', 'round'], 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'walk'], 3, 6], 'line-dasharray': ['case', ['get', 'walk'], ['literal', [1, 1.6]], ['literal', [1, 0]]] } });
      m.addLayer({ id: 'stops-mid', type: 'circle', source: 'stops', filter: ['==', ['get', 'key'], false], minzoom: 11, paint: { 'circle-radius': 3.5, 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } });
      m.addLayer({ id: 'stops-key', type: 'circle', source: 'stops', filter: ['==', ['get', 'key'], true], paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': '#111827', 'circle-stroke-width': 3 } });
    });
    map.current = m;
    return () => m.remove();
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = (): void => {
      const source = m.getSource('journey') as maplibregl.GeoJSONSource | undefined;
      if (!source) return void m.once('load', draw);
      const features: GeoJSON.Feature[] = (journey?.legs ?? []).map((leg) => ({
        type: 'Feature',
        properties: leg.kind === 'walk' ? { color: '#374151', walk: true } : { color: routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId }), walk: false },
        geometry: { type: 'LineString', coordinates: legPath(leg).map((p) => [p.lon, p.lat]) },
      }));
      source.setData({ type: 'FeatureCollection', features });
      const stopSource = m.getSource('stops') as maplibregl.GeoJSONSource | undefined;
      const dots: GeoJSON.Feature[] = [];
      const keyLabels: { p: LatLon & { name: string }; text: string }[] = [];
      (journey?.legs ?? []).forEach((leg) => {
        if (leg.kind !== 'transit') return;
        const color = routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId });
        leg.stops.forEach((p, i) => {
          const key = i === 0 || i === leg.stops.length - 1;
          dots.push({ type: 'Feature', properties: { color, key }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
          if (key) keyLabels.push({ p, text: p.name });
        });
      });
      stopSource?.setData({ type: 'FeatureCollection', features: dots });
      labels.current.forEach((x) => x.remove());
      const seen = new Set<string>();
      labels.current = keyLabels.filter(({ p }) => !seen.has(p.name) && seen.add(p.name)).map(({ p, text }) => {
        const el = document.createElement('div');
        el.className = 'stop-label';
        el.textContent = text;
        return new maplibregl.Marker({ element: el, anchor: 'left' }).setLngLat([p.lon, p.lat]).addTo(m);
      });
      const points: LatLon[] = features.flatMap((f) => (f.geometry as GeoJSON.LineString).coordinates.map(([lon, lat]) => ({ lat: lat as number, lon: lon as number })));
      markers.current.forEach((x) => x.remove());
      markers.current = [[origin, '#15803d'], [destination, '#b91c1c']].flatMap(([p, color]) =>
        p ? [new maplibregl.Marker({ color: color as string }).setLngLat([(p as LatLon).lon, (p as LatLon).lat]).addTo(m)] : []);
      const all = points.length > 0 ? points : [origin, destination].filter((p): p is LatLon => p !== null);
      const fitKey = journey ?? origin ?? destination;
      if (all.length > 0 && fitted.current !== fitKey) {
        fitted.current = fitKey;
        const bounds = new maplibregl.LngLatBounds();
        all.forEach((p) => bounds.extend([p.lon, p.lat]));
        m.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 400 });
      }
    };
    draw();
  }, [journey, origin, destination, shapes, walks]);

  // Live vehicle markers. Drawn apart from the journey so a position refresh never refits the map. Only fresh fixes arrive here.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    vehicleMarkers.current.forEach((x) => x.remove());
    vehicleMarkers.current = vehicles.map((v) => {
      const el = document.createElement('div');
      el.className = 'vehicle-marker';
      el.style.background = routeColor({ mode: v.mode, ...(v.routeShortName ? { shortName: v.routeShortName } : {}), ...(v.routeId ? { id: v.routeId } : {}) });
      el.title = v.label;
      el.setAttribute('aria-label', v.label);
      if (v.bearing !== undefined) {
        const arrow = document.createElement('span');
        arrow.className = 'vehicle-arrow';
        arrow.style.transform = `rotate(${Math.round(v.bearing)}deg)`;
        el.appendChild(arrow);
      }
      return new maplibregl.Marker({ element: el }).setLngLat([v.lon, v.lat]).addTo(m);
    });
  }, [vehicles]);

  return <div ref={box} className="map" />;
}
