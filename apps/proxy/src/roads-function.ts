import { handleCarPark, handleToll } from './roads';
import { roadsFromEnv } from './env';

/** Vercel entry point for /api/toll and /api/carpark (bundled by `npm run build`). */
const deps = roadsFromEnv(process.env);

export default {
  async fetch(request: Request): Promise<Response> {
    if (!deps) return new Response(JSON.stringify({ error: 'Toll prices and car parks are switched off (TFNSW_ROADS).' }), { status: 503, headers: { 'content-type': 'application/json' } });
    return new URL(request.url).pathname.includes('toll') ? handleToll(request, deps) : handleCarPark(request, deps);
  },
};
