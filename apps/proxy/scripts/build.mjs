// Bundles each function and everything it imports into one self-contained file (api/delays.js, api/alerts.js, api/vehicles.js), so Vercel does not have to
// resolve workspace packages. Run by Vercel as the build command (see vercel.json).
import { build } from 'esbuild';

await build({
  entryPoints: { delays: 'src/function.ts', alerts: 'src/alerts-function.ts', vehicles: 'src/vehicles-function.ts', toll: 'src/roads-function.ts', carpark: 'src/roads-function.ts' },
  outdir: 'api',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  // protobufjs and friends are CommonJS and call require() at run time; give the ESM bundle a require.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
