import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
/** The compiled timetable. Override with TIMETABLE_FILE. */
const timetableFile = process.env.TIMETABLE_FILE ?? resolve(here, '../../data/timetable.json');
/** Optional compact binary version (npm run pack-timetable). Used in preference to the JSON when present. */
const shapesFile = timetableFile.replace(/\.json$/, '') + '.shapes.json';
/** Optional on-device walking graph (npm run build-walkgraph). When present, walking paths on the map are routed locally. */
const walkGraphFile = process.env.WALKGRAPH_BIN ?? resolve(here, '../../data/walkgraph.bin');
const binaryFile = process.env.TIMETABLE_BIN ?? resolve(here, '../../data/timetable.bin');

/** The boating water file (npm run build-watergrid), for boat.html. */
const waterGridFile = resolve(here, '../../data/watergrid.bin');

/** The road graph (npm run build-roadgraph) and car parks (npm run extract-osm), for drive.html. */
const roadGraphFile = process.env.ROADGRAPH_BIN ?? resolve(here, '../../data/roadgraph.bin');
const carParksFile = resolve(here, '../../data/carparks.json');
const cycleGraphFile = resolve(here, '../../data/cyclegraph.bin');

function serve(server: import('vite').ViteDevServer, url: string, file: string, type: string, missing: string): void {
  server.middlewares.use(url, (_req, res) => {
    if (!existsSync(file)) {
      res.statusCode = 404;
      res.end(missing);
      return;
    }
    res.setHeader('content-type', type);
    res.setHeader('content-length', String(statSync(file).size));
    createReadStream(file).pipe(res);
  });
}

/** Serves the timetable at /timetable.json in dev and copies it into the build output. */
function timetablePlugin(): Plugin {
  return {
    name: 'timetable-file',
    configureServer(server) {
      serve(server, '/timetable.json', timetableFile, 'application/json', 'timetable.json not found. Run: npm run compile-gtfs -- --out data/timetable.json data/gtfs/complete');
      serve(server, '/timetable.shapes.json', shapesFile, 'application/json', 'No route shapes (optional). Recompile with npm run compile-gtfs to create them.');
      serve(server, '/walkgraph.bin', walkGraphFile, 'application/octet-stream', 'walkgraph.bin not found (optional). Run: npm run build-walkgraph');
      serve(server, '/watergrid.bin', waterGridFile, 'application/octet-stream', 'watergrid.bin not found (optional). Run: npm run build-watergrid');
      serve(server, '/roadgraph.bin', roadGraphFile, 'application/octet-stream', 'roadgraph.bin not found. Run: npm run build-roadgraph');
      serve(server, '/cyclegraph.bin', cycleGraphFile, 'application/octet-stream', 'cyclegraph.bin not found. Run: npm run build-cyclegraph');
      serve(server, '/carparks.json', carParksFile, 'application/json', 'carparks.json not found (optional). Run: npm run extract-osm');
      serve(server, '/timetable.bin', binaryFile, 'application/octet-stream', 'timetable.bin not found (optional). Run: npm run pack-timetable');
    },
    writeBundle(options) {
      if (existsSync(waterGridFile)) {
        const dir = options.dir ?? resolve(here, 'dist');
        mkdirSync(dir, { recursive: true });
        copyFileSync(waterGridFile, resolve(dir, 'watergrid.bin'));
      }
      for (const [file, name] of [[roadGraphFile, 'roadgraph.bin'], [carParksFile, 'carparks.json'], [cycleGraphFile, 'cyclegraph.bin']] as const) {
        if (!existsSync(file)) continue;
        const dir = options.dir ?? resolve(here, 'dist');
        mkdirSync(dir, { recursive: true });
        copyFileSync(file, resolve(dir, name));
      }
      if (existsSync(walkGraphFile)) {
        const dir = options.dir ?? resolve(here, 'dist');
        mkdirSync(dir, { recursive: true });
        copyFileSync(walkGraphFile, resolve(dir, 'walkgraph.bin'));
      }
      // The nightly release (npm run fetch-timetable) provides only the binary file, so either form is enough.
      if (!existsSync(timetableFile) && !existsSync(binaryFile)) return this.warn(`No timetable at ${timetableFile} or ${binaryFile}; the build will not include one.`);
      const out = options.dir ?? resolve(here, 'dist');
      mkdirSync(out, { recursive: true });
      if (existsSync(timetableFile)) copyFileSync(timetableFile, resolve(out, 'timetable.json'));
      if (existsSync(shapesFile)) copyFileSync(shapesFile, resolve(out, 'timetable.shapes.json'));
      if (existsSync(binaryFile)) copyFileSync(binaryFile, resolve(out, 'timetable.bin'));
    },
  };
}

/**
 * Runs the live-data proxy (apps/proxy) inside the dev server, so `npm run web` is all that is needed for live delays, alerts and
 * vehicles. The same handlers as the Vercel functions answer /api/delays, /api/alerts and /api/vehicles; the key is read here, in
 * the server process, and never reaches the page (only VITE_ variables do).
 *
 * Where the key comes from: TFNSW_API_KEY in the shell, or in .env.local (here or in the project root). For offline testing set
 * FIXTURE_FILE, ALERTS_FIXTURE_FILE or VEHICLES_FIXTURE_FILE (see apps/proxy/src/env.ts). With none of them the built-in proxy stays
 * off and the pages say live data is not set up. If VITE_LIVE_URL is already set (a deployed proxy, say) it is used as it is and the
 * built-in proxy stays off, so the page never mixes two sources. Set DEV_PROXY=0 to switch it off.
 */
function liveProxyPlugin(): Plugin {
  let serverEnv: Record<string, string | undefined> = {};
  let enabled = false;
  return {
    name: 'live-proxy',
    apply: 'serve',
    config(_config, { mode }) {
      const root = resolve(here, '../..');
      serverEnv = { ...loadEnv(mode, root, ''), ...loadEnv(mode, here, ''), ...process.env };
      const wanted = serverEnv.DEV_PROXY !== '0' && !serverEnv.VITE_LIVE_URL;
      const haveSource = Boolean(serverEnv.TFNSW_API_KEY || serverEnv.FIXTURE_FILE || serverEnv.ALERTS_FIXTURE_FILE || serverEnv.VEHICLES_FIXTURE_FILE);
      enabled = wanted && haveSource;
      // Toll prices and car parks (v206) spend the key, so they need their own switch.
      if (enabled && serverEnv.TFNSW_ROADS === 'on' && serverEnv.TFNSW_API_KEY) process.env.VITE_ROADS_URL = process.env.VITE_ROADS_URL || '/api';
      if (enabled) {
        // Read by Vite when it builds import.meta.env for the page (the page reads relative addresses against its own origin).
        process.env.VITE_LIVE_URL = '/api/delays';
        process.env.VITE_ALERTS_URL = process.env.VITE_ALERTS_URL || '/api/alerts';
        process.env.VITE_VEHICLES_URL = process.env.VITE_VEHICLES_URL || '/api/vehicles';
      }
    },
    async configureServer(server) {
      if (!enabled) {
        const why = serverEnv.DEV_PROXY === '0' ? 'switched off (DEV_PROXY=0)' : serverEnv.VITE_LIVE_URL ? `using VITE_LIVE_URL (${serverEnv.VITE_LIVE_URL})` : 'off: set TFNSW_API_KEY to turn on live data';
        server.config.logger.info(`  live proxy: ${why}`);
        return;
      }
      const proxyDir = resolve(here, '../proxy/src');
      const { depsFromEnv, roadsFromEnv } = (await server.ssrLoadModule(resolve(proxyDir, 'env.ts'))) as typeof import('../proxy/src/env');
      const { createProxyMiddleware } = (await server.ssrLoadModule(resolve(proxyDir, 'middleware.ts'))) as typeof import('../proxy/src/middleware');
      const deps = depsFromEnv(serverEnv);
      if ('error' in deps) {
        server.config.logger.warn(`  live proxy: ${deps.error}`);
        return;
      }
      server.middlewares.use('/api', createProxyMiddleware(deps, roadsFromEnv(serverEnv)));
      const fixtures = serverEnv.FIXTURE_FILE || serverEnv.ALERTS_FIXTURE_FILE || serverEnv.VEHICLES_FIXTURE_FILE;
      server.config.logger.info(`  live proxy: on at /api/delays, /api/alerts and /api/vehicles (${fixtures ? 'fixture files, no key used' : 'Transport for NSW, key from the server environment'})`);
    },
  };
}

export default defineConfig({
  plugins: [react(), timetablePlugin(), liveProxyPlugin()],
  worker: { format: 'es' },
  // Five pages (the fifth is cycling, cycle.html): the planner (index.html), the data browser (data.html), boating (boat.html) and driving (drive.html).
  build: { rollupOptions: { input: { main: resolve(here, 'index.html'), data: resolve(here, 'data.html'), boat: resolve(here, 'boat.html'), drive: resolve(here, 'drive.html'), cycle: resolve(here, 'cycle.html') } } },
  server: { host: '127.0.0.1', port: 5173 },
});
