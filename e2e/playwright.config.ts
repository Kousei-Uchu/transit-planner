import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

/**
 * Browser checks for the web app (the manual "Web" checklist in scripts/pending-tests.sh, automated).
 *
 * By default they run against the tiny test network in packages/bridge/golden/v1 (Alpha, Beta, Gamma Station and Delta Wharf, 8 December 2026),
 * so they need no key, no timetable download and no proxy. To run them on the real timetable instead, set E2E_REAL=1 (uses data/timetable.bin)
 * and E2E_FROM, E2E_TO, E2E_DATE, E2E_TIME (defaults for Sydney: Central, Parramatta, a weekday, 08:30; pick a date the timetable covers).
 * E2E_CHROMIUM (a browser file) and E2E_CHROMIUM_ARGS (JSON list) let a machine without Playwright's own browser use another one.
 */
const root = resolve(__dirname, '..');
const real = process.env.E2E_REAL === '1';
/** Names the output files, so a run on the test network and a run on the real timetable do not overwrite each other. */
const tag = real ? '-real' : '';
const dataEnv: Record<string, string> = real ? {} : { TIMETABLE_FILE: resolve(root, 'data/none.json'), TIMETABLE_BIN: resolve(root, 'packages/bridge/golden/v1/fixture-timetable.bin') };
const server = (port: number, extra: Record<string, string> = {}) => ({
  command: `npx vite --port ${port} --strictPort --host 127.0.0.1 --bypass-lock`,
  cwd: resolve(root, 'apps/web'),
  url: `http://127.0.0.1:${port}/`,
  reuseExistingServer: false,
  timeout: 120_000,
  env: { ...process.env as Record<string, string>, ...dataEnv, ...extra },
});

export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: resolve(root, `data/e2e-results${tag}.json`) }]],
  outputDir: resolve(root, `data/e2e-artifacts${tag}`),
  use: {
    baseURL: 'http://127.0.0.1:5191',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM, args: JSON.parse(process.env.E2E_CHROMIUM_ARGS ?? '[]').concat(['--no-sandbox']) }
      : {},
  },
  webServer: [
    // No live address, whatever is in a .env file of the web app: the first test expects "Scheduled times only".
    // v114: DEV_PROXY=0 as well. With TFNSW_API_KEY exported, the dev server starts its own live proxy whenever VITE_LIVE_URL is empty,
    // and the page then says "Live data updated" instead (found in the 12 December run that had a key set).
    // VITE_ROADS_URL only affects drive.html; its requests are answered inside the test (v206).
    server(5191, { VITE_LIVE_URL: '', DEV_PROXY: '0', VITE_ROADS_URL: '/api' }),
    // The same app, told a live proxy exists at an address nothing listens on: the "Live data unavailable" checks.
    server(5192, { VITE_LIVE_URL: 'http://127.0.0.1:9/api/delays' }),
  ],
});
