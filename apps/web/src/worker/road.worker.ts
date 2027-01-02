/// <reference lib="webworker" />
import { createBridge } from '@transit/bridge/src/index';

/** Driving on the web (v202): the same bridge calls as the iPhone, off the page's thread. The road files are read on the first call. */
const bridge = createBridge();
let loading: Promise<void> | undefined;

async function file(name: string): Promise<Uint8Array | undefined> {
  const r = await fetch(name);
  // A dev server or host may answer a missing file with the page itself.
  if (!r.ok || r.headers.get('content-type')?.includes('text/html')) return undefined;
  return new Uint8Array(await r.arrayBuffer());
}
const check = (reply: string): void => {
  const r = JSON.parse(reply) as { ok: boolean; error?: { message: string } };
  if (!r.ok) throw new Error(r.error?.message);
};

let cycling: Promise<void> | undefined;
async function loadCycle(): Promise<void> {
  const graph = await file('/cyclegraph.bin');
  if (!graph) throw new Error('No cycling file. Run: npm run build-cyclegraph');
  check(bridge.loadCycleGraph(graph));
}

async function load(): Promise<void> {
  const roads = await file('/roadgraph.bin');
  if (!roads) throw new Error('No road file. Run: npm run build-roadgraph');
  check(bridge.loadRoadGraph(roads));
  // Both optional: without them a walk is estimated and there are no car parks.
  const walk = await file('/walkgraph.bin');
  if (walk) check(bridge.loadWalkGraph(walk));
  const parks = await file('/carparks.json');
  if (parks) check(bridge.loadCarParks(parks));
}

self.onmessage = async (e: MessageEvent<{ id: number; method: string; args: unknown }>) => {
  const { id, method, args } = e.data;
  try {
    if (method === 'routeCycle') await (cycling ??= loadCycle());
    else await (loading ??= load());
    self.postMessage({ id, reply: bridge.call(method, JSON.stringify(args)) });
  } catch (err) {
    loading = undefined;
    cycling = undefined;
    self.postMessage({ id, reply: JSON.stringify({ ok: false, error: { message: err instanceof Error ? err.message : String(err) } }) });
  }
};
