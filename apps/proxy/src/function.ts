import { handleDelays } from './handler';
import { depsFromEnv } from './env';

/** Vercel entry point (bundled to api/delays.js by `npm run build`). Module-level state survives warm invocations, which is what the cache relies on. */
const deps = depsFromEnv(process.env);

export default {
  async fetch(request: Request): Promise<Response> {
    if ('error' in deps) {
      return new Response(JSON.stringify({ error: deps.error }), { status: 503, headers: { 'content-type': 'application/json' } });
    }
    return handleDelays(request, deps);
  },
};
