import { handleVehicles } from './vehicles';
import { depsFromEnv } from './env';

/** Vercel entry point for /api/vehicles (bundled to api/vehicles.js by `npm run build`). */
const deps = depsFromEnv(process.env);

export default {
  async fetch(request: Request): Promise<Response> {
    if ('error' in deps) {
      return new Response(JSON.stringify({ error: deps.error }), { status: 503, headers: { 'content-type': 'application/json' } });
    }
    return handleVehicles(request, deps);
  },
};
