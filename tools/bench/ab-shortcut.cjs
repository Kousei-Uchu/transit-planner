// Compares routing with and without v170's "walk through the bends" shortcut, on the same roads in the same run.
// Both come from the one built bridge: the old behaviour is made by switching the shortcut off in a copy of the script.
//   npm run build-bridge && node --jitless tools/bench/ab-shortcut.cjs
// "queued" counts the places the search put on its queue. It is the same on any machine, however busy.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const root = join(__dirname, '..', '..');
const script = readFileSync(join(root, 'packages/bridge/dist/engine-bridge.js'), 'utf8');
const roads = readFileSync(join(root, 'data/roadgraph.bin'));
const timetable = readFileSync(join(root, 'packages/bridge/golden/v1/fixture-timetable.bin'));

// Changes one spot in the script, and stops if it is not there: a silent miss would compare a version with itself.
const patch = (text, find, add) => {
  if (!find.test(text)) throw new Error(`Cannot find ${find} in the built script.`);
  return text.replace(find, (found) => found + add);
};
const oldScript = patch(script, /function onlyWayOn\([^)]*\)\s*\{/, ' return -1;');
const counting = (text) => patch(text, /\n\s*push\(key, item\)\s*\{/, ' globalThis.queued = (globalThis.queued || 0) + 1;');

const reply = (text) => {
  const r = JSON.parse(text);
  if (!r.ok) throw new Error(r.error.message);
  return r.result;
};
function load(text) {
  const context = vm.createContext({});
  vm.runInContext(text, context);
  const bridge = vm.runInContext('TransitBridge.createBridge()', context);
  reply(bridge.loadTimetable(timetable));
  reply(bridge.loadRoadGraph(roads));
  return { context, bridge };
}

const versions = { old: load(oldScript), new: load(script), oldCount: load(counting(oldScript)), newCount: load(counting(script)) };
const P = {
  'Town Hall': [-33.8731, 151.2065], Parramatta: [-33.815, 151.001], Liverpool: [-33.9246, 150.924], Hornsby: [-33.7027, 151.0993],
  'Manly Wharf': [-33.7993, 151.2859], 'Bondi Beach': [-33.8915, 151.2767],
};
const TRIPS = [['Town Hall', 'Bondi Beach'], ['Town Hall', 'Parramatta'], ['Town Hall', 'Manly Wharf'], ['Liverpool', 'Town Hall'], ['Hornsby', 'Town Hall']];
const RUNS = 5;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

for (const [title, avoid] of [['No preferences', undefined], ['Avoiding tolls and motorways', { toll: 'avoid', motorway: 'avoid' }]]) {
  console.log(`\n${title} (middle of ${RUNS} runs)`);
  for (const [a, b] of TRIPS) {
    const at = (n) => ({ lat: P[n][0], lon: P[n][1] });
    const request = JSON.stringify({ from: at(a), to: at(b), avoid });
    const times = { old: [], new: [] };
    const answers = {};
    // Alternate which version goes first, so a passing slow spell on the machine falls on both alike.
    for (let run = 0; run < RUNS; run++) {
      for (const name of run % 2 ? ['new', 'old'] : ['old', 'new']) {
        const start = performance.now();
        answers[name] = reply(versions[name].bridge.call('routeDrive', request));
        times[name].push(performance.now() - start);
      }
    }
    const queued = (name) => {
      versions[name].context.queued = 0;
      reply(versions[name].bridge.call('routeDrive', request));
      return versions[name].context.queued;
    };
    const same = answers.old.found === answers.new.found && Math.abs((answers.old.seconds ?? 0) - (answers.new.seconds ?? 0)) < 0.5;
    console.log(
      `${`${a} to ${b}`.padEnd(28)} v169 ${String(Math.round(median(times.old))).padStart(5)} ms, queued ${String(queued('oldCount')).padStart(7)}` +
        `   v170 ${String(Math.round(median(times.new))).padStart(5)} ms, queued ${String(queued('newCount')).padStart(7)}${same ? '' : '   ROUTES DIFFER'}`,
    );
  }
}
