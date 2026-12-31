import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import type { LatLon } from '@transit/engine';

export interface MapPoint extends LatLon { label?: string }

interface Props {
  points: readonly MapPoint[];
  /** The route line, if known. Without one the points are joined in order when `joinPoints` is set. */
  line?: readonly LatLon[];
  joinPoints?: boolean;
  color: string;
  height?: number;
}

const EMPTY = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;

/** A map of some stops and an optional line, fitted to what it shows. Labels are drawn only for points that have one. */
export function DataMap({ points, line, joinPoints = false, color, height = 320 }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map>();
  const labels = useRef<maplibregl.Marker[]>([]);

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current,
      center: [151.2093, -33.8688],
      zoom: 10,
      style: {
        version: 8,
        sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.on('load', () => {
      m.addSource('line', { type: 'geojson', data: EMPTY });
      m.addSource('points', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'line-casing', type: 'line', source: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#111827', 'line-width': 7, 'line-opacity': 0.5 } });
      m.addLayer({ id: 'line-main', type: 'line', source: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4 } });
      m.addLayer({ id: 'points', type: 'circle', source: 'points', paint: { 'circle-radius': 4.5, 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2.5 } });
    });
    map.current = m;
    return () => m.remove();
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const draw = (): void => {
      const lineSource = m.getSource('line') as maplibregl.GeoJSONSource | undefined;
      const pointSource = m.getSource('points') as maplibregl.GeoJSONSource | undefined;
      if (!lineSource || !pointSource) return void m.once('load', draw);
      const path = line && line.length > 1 ? line : joinPoints ? points : [];
      lineSource.setData(path.length > 1
        ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: path.map((p) => [p.lon, p.lat]) } }] }
        : EMPTY);
      pointSource.setData({
        type: 'FeatureCollection',
        features: points.map((p) => ({ type: 'Feature', properties: { color }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
      });
      for (const marker of labels.current) marker.remove();
      labels.current = points.filter((p) => p.label).map((p) => {
        const el = document.createElement('div');
        el.className = 'stop-label';
        el.textContent = p.label as string;
        return new maplibregl.Marker({ element: el, anchor: 'left' }).setLngLat([p.lon, p.lat]).addTo(m);
      });
      const all = [...(line ?? []), ...points];
      if (all.length === 0) return;
      const bounds = new maplibregl.LngLatBounds();
      for (const p of all) bounds.extend([p.lon, p.lat]);
      m.fitBounds(bounds, { padding: 40, maxZoom: 16, duration: 0 });
    };
    draw();
  }, [points, line, joinPoints, color]);

  return <div ref={box} className="data-map" style={{ height }} />;
}
