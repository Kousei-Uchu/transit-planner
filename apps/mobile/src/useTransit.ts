import { Asset } from 'expo-asset';
import { useEffect, useRef, useState } from 'react';
import { TransitEngine, decodeTimetable, type Journey, type JourneyQuery } from '@transit/engine';
import { buildGroups, modeBit, type PlaceGroup } from '@transit/app-core';

// Created by `npm run prep` (scripts/prep-data.mjs).
const TIMETABLE_MODULE: number = require('../assets/timetable.bin');
const SHAPES_MODULE: number = require('../assets/shapes.dat');

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function fetchAsset(module: number): Promise<Response> {
  const asset = Asset.fromModule(module);
  await asset.downloadAsync();
  return fetch(asset.localUri ?? asset.uri);
}

export interface Transit {
  status: 'loading' | 'ready' | 'error';
  message: string;
  groups: PlaceGroup[];
  shapes: Record<string, string> | null;
  plan: (query: JourneyQuery) => { journeys: Journey[]; ms: number };
}

/** Loads the bundled timetable once and builds the engine. Timings are shown in the UI so they can be read off the phone. */
export function useTransit(): Transit {
  const engine = useRef<TransitEngine | undefined>(undefined);
  const [state, setState] = useState<Omit<Transit, 'plan'>>({ status: 'loading', message: 'Loading timetable…', groups: [], shapes: null });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const t0 = Date.now();
        const bytes = new Uint8Array(await (await fetchAsset(TIMETABLE_MODULE)).arrayBuffer());
        const t1 = Date.now();
        await tick();
        const timetable = decodeTimetable(bytes);
        const t2 = Date.now();
        await tick();
        engine.current = new TransitEngine(timetable);
        const stopModes = new Uint8Array(timetable.stops.length);
        for (const pattern of timetable.patterns) {
          const bit = modeBit(timetable.routes[pattern.routeIndex]?.mode ?? 'other');
          for (const stop of pattern.stops) stopModes[stop] |= bit;
        }
        const groups = buildGroups(timetable.stops, stopModes);
        const t3 = Date.now();
        let shapes: Record<string, string> | null = null;
        try {
          shapes = ((await (await fetchAsset(SHAPES_MODULE)).json()) as { shapes?: Record<string, string> }).shapes ?? null;
        } catch {
          shapes = null;
        }
        if (cancelled) return;
        setState({
          status: 'ready',
          message: `Timetable ready: read ${t1 - t0} ms, decode ${t2 - t1} ms, index ${t3 - t2} ms. Data from Transport for NSW, CC BY.`,
          groups,
          shapes: shapes && Object.keys(shapes).length > 0 ? shapes : null,
        });
      } catch (error) {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? error.message : String(error), groups: [], shapes: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const plan: Transit['plan'] = (query) => {
    if (!engine.current) throw new Error('Timetable is not loaded yet.');
    const started = Date.now();
    const journeys = engine.current.plan(query);
    return { journeys, ms: Date.now() - started };
  };
  return { ...state, plan };
}
