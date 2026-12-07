import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAlerts } from './alerts';
import { handleDelays, type ProxyDeps } from './handler';
import { handleVehicles } from './vehicles';

/**
 * Sends one request to the right handler by the last part of its path (/api/delays, /api/alerts, /api/vehicles).
 * Returns null for any other path so the caller can carry on (a dev server hands the request to its next handler).
 */
export async function routeProxyRequest(request: Request, deps: ProxyDeps): Promise<Response | null> {
  const name = new URL(request.url).pathname.replace(/\/+$/, '').split('/').pop();
  if (name === 'delays') return handleDelays(request, deps);
  if (name === 'alerts') return handleAlerts(request, deps);
  if (name === 'vehicles') return handleVehicles(request, deps);
  return null;
}

type Next = (error?: unknown) => void;
/** Connect adds `originalUrl` (the address before a mount prefix such as /api was removed). */
type ConnectRequest = IncomingMessage & { originalUrl?: string };

/**
 * Connect-style middleware (what Vite's dev server uses) that serves the three live endpoints from the same handlers the Vercel
 * functions use, so `npm run web` needs no second terminal. The API key stays in the server process.
 */
export function createProxyMiddleware(deps: ProxyDeps): (req: ConnectRequest, res: ServerResponse, next: Next) => void {
  return (req, res, next) => {
    const url = req.originalUrl ?? req.url ?? '/';
    const request = new Request(`http://localhost${url.startsWith('/') ? url : `/${url}`}`, { method: req.method ?? 'GET' });
    routeProxyRequest(request, deps)
      .then(async (response) => {
        if (!response) return next();
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      })
      .catch(next);
  };
}
