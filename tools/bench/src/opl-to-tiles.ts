/** Turns osmium's line format (OPL) into the Overpass-shaped JSON the builders read (v191). `paths` keeps footways only where bikes may go. */
import { createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const [input, output, kind] = process.argv.slice(2) as [string, string, string?];
// OPL writes awkward characters as %hex%.
const plain = (s: string) => s.replace(/%([0-9a-fA-F]+)%/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
const kinds = { n: 'node', w: 'way', r: 'relation' } as const;
const out = createWriteStream(output);
out.write('{"elements":[');
let count = 0;
for await (const line of createInterface({ input: createReadStream(input), crlfDelay: Infinity })) {
  const fields = line.split(' ');
  const type = kinds[fields[0]![0] as keyof typeof kinds];
  if (!type) continue;
  const field = (letter: string) => fields.slice(1).find((f) => f[0] === letter)?.slice(1) ?? '';
  const tags = Object.fromEntries(field('T').split(',').filter(Boolean).map((t) => t.split('=').map(plain) as [string, string]));
  if (kind === 'paths' && type === 'way' && tags.highway === 'footway' && !/^(yes|designated)$/.test(tags.bicycle ?? '')) continue;
  const element = {
    type,
    id: Number(fields[0]!.slice(1)),
    ...(Object.keys(tags).length ? { tags } : {}),
    ...(type === 'node' ? { lat: Number(field('y')), lon: Number(field('x')) } : {}),
    ...(type === 'way' ? { nodes: field('N').split(',').filter(Boolean).map((n) => Number(n.slice(1))) } : {}),
    ...(type === 'relation'
      ? { members: field('M').split(',').filter(Boolean).map((m) => ({ type: kinds[m[0] as keyof typeof kinds], ref: Number(m.slice(1, m.indexOf('@'))), role: plain(m.slice(m.indexOf('@') + 1)) })) }
      : {}),
  };
  if (!out.write((count++ ? ',\n' : '\n') + JSON.stringify(element))) await once(out, 'drain');
}
out.end(']}\n');
await once(out, 'finish');
if (count === 0) throw new Error(`Nothing was read from ${input}`);
console.log(`${output}: ${count} elements`);
