import { createServer } from 'node:http';
import { routeProxyRequest } from './middleware';
import { depsFromEnv } from './env';

/** Local server for development: `npm run proxy` (needs TFNSW_API_KEY, or FIXTURE_FILE=trip-updates.pb and/or ALERTS_FIXTURE_FILE=alerts.pb and/or VEHICLES_FIXTURE_FILE=vehicles.pb for no key). */
const deps = depsFromEnv(process.env);
if ('error' in deps) {
  console.error(`${deps.error} Set TFNSW_API_KEY, or FIXTURE_FILE / ALERTS_FIXTURE_FILE for offline testing.`);
  process.exit(1);
}
const port = Number(process.env.PORT ?? 8787);

createServer(async (req, res) => {
  const request = new Request(`http://localhost:${port}${req.url ?? '/'}`, { method: req.method });
  // Any other path has always been answered as delays here, so keep that.
  const response = (await routeProxyRequest(request, deps)) ?? (await routeProxyRequest(new Request(`http://localhost:${port}/api/delays${new URL(request.url).search}`, { method: req.method }), deps))!;
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1', () => {
  console.log(`Live proxy on http://127.0.0.1:${port}/api/delays, /api/alerts and /api/vehicles  (${process.env.FIXTURE_FILE || process.env.ALERTS_FIXTURE_FILE || process.env.VEHICLES_FIXTURE_FILE ? 'fixture mode' : 'TfNSW'})`);
});
