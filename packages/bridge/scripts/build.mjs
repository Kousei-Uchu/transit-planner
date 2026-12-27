// Bundles the bridge into one script with no imports, for JavaScriptCore in the iPhone app (docs/ios-native-swiftui.md 5.1).
// Output: packages/bridge/dist/engine-bridge.js, which sets globalThis.TransitBridge.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
await build({
  entryPoints: [`${here}src/global.ts`],
  outfile: `${here}dist/engine-bridge.js`,
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  mainFields: ['main'],
  target: 'es2020', // a conservative language level for JavaScriptCore; the iPhone 11 runs current iOS
  minify: process.argv.includes('--minify'),
  legalComments: 'none',
  logLevel: 'warning',
});
console.log('Created packages/bridge/dist/engine-bridge.js');
