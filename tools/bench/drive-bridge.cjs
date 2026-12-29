// Times `routeDrive` through the bundled script the iPhone app ships, with the compiler off (v168). An app's JavaScriptCore runs
// without one, so the usual check-roadgraph times are much faster than the phone will be.
//   npm run build-bridge && node --jitless tools/bench/drive-bridge.cjs
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const root = join(__dirname, '..', '..');
const need = (path, how) => {
  const full = join(root, path);
  if (!existsSync(full)) { console.error(`No ${path}. ${how}`); process.exit(1); }
  return full;
};
// Every `call` needs a timetable loaded; driving does not read it, so the small one the tests use will do.
const timetable = need('packages/bridge/golden/v1/fixture-timetable.bin', 'It is part of the repository.');
const script = readFileSync(need('packages/bridge/dist/engine-bridge.js', 'Run: npm run build-bridge'), 'utf8');
const roads = readFileSync(need('data/roadgraph.bin', 'Run: npm run build-roadgraph'));

const context = vm.createContext({});
vm.runInContext(script, context);
const bridge = vm.runInContext('TransitBridge.createBridge()', context);
const reply = (text) => {
  const r = JSON.parse(text);
  if (!r.ok) throw new Error(r.error.message);
  return r.result;
};
reply(bridge.loadTimetable(readFileSync(timetable)));
let t = Date.now();
reply(bridge.loadRoadGraph(roads));
console.log(`road graph read in ${Date.now() - t} ms (compiler ${process.execArgv.includes('--jitless') ? 'off, like the app' : 'ON: add --jitless'})\n`);

const P = {
  'Town Hall': [-33.8731, 151.2065], Parramatta: [-33.815, 151.001], Liverpool: [-33.9246, 150.924], Hornsby: [-33.7027, 151.0993],
  'Manly Wharf': [-33.7993, 151.2859], 'Bondi Beach': [-33.8915, 151.2767],
};
for (const [title, avoid] of [['No preferences', undefined], ['\nAvoiding tolls', { toll: 'avoid' }], ['\nAvoiding tolls and motorways', { toll: 'avoid', motorway: 'avoid' }]]) {
  console.log(title);
  for (const [a, b] of [['Town Hall', 'Bondi Beach'], ['Town Hall', 'Parramatta'], ['Town Hall', 'Manly Wharf'], ['Liverpool', 'Town Hall'], ['Hornsby', 'Town Hall']]) {
    const at = (n) => ({ lat: P[n][0], lon: P[n][1] });
    t = Date.now();
    const r = reply(bridge.call('routeDrive', JSON.stringify({ from: at(a), to: at(b), avoid })));
    const took = Date.now() - t;
    console.log(`${`${a} to ${b}`.padEnd(28)} ${r.found ? `${(r.metres / 1000).toFixed(1)} km  ${Math.round(r.seconds / 60)} min  [${took} ms]` : r.reason}`);
  }
}
