// Prints the turn-by-turn steps for one trip on your own road file, so they can be checked against a map app (v171).
//   npm run build-bridge && node tools/bench/drive-steps.cjs
//   node tools/bench/drive-steps.cjs -33.8731,151.2065 -33.8915,151.2767
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const root = join(__dirname, '..', '..');
const context = vm.createContext({});
vm.runInContext(readFileSync(join(root, 'packages/bridge/dist/engine-bridge.js'), 'utf8'), context);
const bridge = vm.runInContext('TransitBridge.createBridge()', context);
const reply = (text) => {
  const r = JSON.parse(text);
  if (!r.ok) throw new Error(r.error.message);
  return r.result;
};
// Every call needs a timetable loaded; driving does not read it.
reply(bridge.loadTimetable(readFileSync(join(root, 'packages/bridge/golden/v1/fixture-timetable.bin'))));
reply(bridge.loadRoadGraph(readFileSync(join(root, 'data/roadgraph.bin'))));

const point = (text) => {
  const [lat, lon] = text.split(',').map(Number);
  return { lat, lon };
};
// Town Hall to Bondi Beach unless two "lat,lon" arguments are given.
const [from = '-33.8731,151.2065', to = '-33.8915,151.2767'] = process.argv.slice(2);
const r = reply(bridge.call('routeDrive', JSON.stringify({ from: point(from), to: point(to) })));
if (!r.found) {
  console.log(`No route: ${r.reason}`);
  process.exit(1);
}
console.log(`${(r.metres / 1000).toFixed(1)} km, ${Math.round(r.seconds / 60)} min, ${r.steps.length} steps\n`);
r.steps.forEach((s, i) => {
  const distance = s.metres >= 1000 ? `${(s.metres / 1000).toFixed(1)} km` : s.metres > 0 ? `${Math.round(s.metres / 10) * 10} m` : '';
  console.log(`${String(i + 1).padStart(3)}. ${s.text.padEnd(70)} ${distance}`);
});
