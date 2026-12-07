import { handleAlerts } from './alerts';
import { depsFromEnv } from './env';

/** Vercel entry point for /api/alerts (bundled to api/alerts.js by `npm run build`). */
const deps = depsFromEnv(process.env);

export default {
  async fetch(request: Request): Promise<Response> {
    if ('error' in deps) {
      return new Response(JSON.stringify({ error: deps.error }), { status: 503, headers: { 'content-type': 'application/json' } });
    }
    return handleAlerts(request, deps);
  },
};
