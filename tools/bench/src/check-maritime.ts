/**
 * Reads TfNSW Maritime's open data files and prints what they hold, so the boating logic can be fitted to the real fields (M11).
 * v161: the Maritime API was DECOMMISSIONED on 18 November 2025 (TfNSW documentation v2.1), so every call to it returns HTTP 500;
 * the data is still published as downloadable files (GeoJSON, CSV, KML, shapefile), refreshed weekly. This finds each dataset through the
 * Data.NSW catalogue, downloads its GeoJSON into data/maritime/ and prints the feature count, geometry kinds and field names.
 * The open data portal may want your TFNSW_API_KEY for the download itself; it is sent if set and never printed.
 *   npm run check-maritime
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const CKAN = 'https://data.nsw.gov.au/data/api/3/action';
const WANT = [/speed zone/i, /aids? to navigation/i, /shallow water/i, /wash restriction/i, /restricted zone/i, /towing restriction/i];
const key = process.env.TFNSW_API_KEY;
const headers: Record<string, string> = key ? { Authorization: `apikey ${key}` } : {};
interface Resource { name?: string; format?: string; url?: string }
interface Pkg { title?: string; resources?: Resource[] }
mkdirSync('data/maritime', { recursive: true });

const pkgs: Pkg[] = [];
for (const q of ['maritime NSW', 'maritime restricted zone', 'maritime NSW restriction']) {
  const res = await fetch(`${CKAN}/package_search?q=${encodeURIComponent(q)}&rows=100`);
  if (!res.ok) { console.log(`Data.NSW catalogue (${q}): HTTP ${res.status}`); continue; }
  for (const p of ((await res.json()) as { result?: { results?: Pkg[] } }).result?.results ?? []) if (!pkgs.some((x) => x.title === p.title)) pkgs.push(p);
}
if (pkgs.length === 0) process.exit(1);
console.log(`catalogue: ${pkgs.filter((p) => /maritime/i.test(p.title ?? '')).map((p) => p.title).join(' | ')}`);
const seen = new Set<string>();
let failed = 0;
for (const re of WANT) {
  const pkg = pkgs.find((p) => re.test(p.title ?? '') && /maritime/i.test(p.title ?? '') && !seen.has(p.title ?? ''));
  if (!pkg) { console.log(`${re.source}: not found in the catalogue`); failed++; continue; }
  seen.add(pkg.title ?? '');
  const geo = (pkg.resources ?? []).find((r) => /geo\s*json/i.test(`${r.format ?? ''} ${r.name ?? ''}`));
  if (!geo?.url) { console.log(`${pkg.title}: no GeoJSON file listed`); failed++; continue; }
  try {
    const r = await fetch(geo.url, { headers });
    if (!r.ok) { console.log(`${pkg.title}: download HTTP ${r.status} (${geo.url})`); failed++; continue; }
    const text = await r.text();
    const file = `data/maritime/${(pkg.title ?? 'dataset').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.geojson`;
    writeFileSync(file, text);
    const j = JSON.parse(text) as { features?: { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> }[]; crs?: unknown };
    const f = j.features ?? [];
    const kinds = new Map<string, number>();
    for (const x of f) kinds.set(x.geometry?.type ?? 'none', (kinds.get(x.geometry?.type ?? 'none') ?? 0) + 1);
    console.log(`${pkg.title}: ${f.length} features, ${[...kinds].map(([t, n]) => `${t} x${n}`).join(', ')}  -> ${file}`);
    if (f[0]) {
      console.log(`   fields: ${Object.keys(f[0].properties ?? {}).join(', ')}`);
      console.log(`   sample: ${JSON.stringify(f[0].properties).slice(0, 260)}`);
      let c: unknown = f[0].geometry?.coordinates;
      while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
      console.log(`   first coordinate: ${JSON.stringify(c)}${j.crs ? '  (file declares a crs: ' + JSON.stringify(j.crs).slice(0, 80) + ')' : ''}`);
      // Numeric codes and contour values: count each value, so their meaning can be matched to the icons or to a chart.
      for (const field of ['TYPE', 'CONTOUR', 'TOWING_RESTRICTION_TYPE', 'SPEED_LIMIT_KNOTS']) {
        if (!(field in (f[0].properties ?? {}))) continue;
        const counts = new Map<string, number>();
        for (const x of f) counts.set(String(x.properties?.[field]), (counts.get(String(x.properties?.[field])) ?? 0) + 1);
        const rows = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([v, n]) => `${v}:${n}`).join('  ');
        console.log(`   ${field} values (value:count): ${rows}${counts.size > 40 ? `  ... ${counts.size} kinds` : ''}`);
      }
    }
    // The aids dataset also lists an icon pack (EMF files); its file names may carry the meaning of each TYPE code.
    const icons = (pkg.resources ?? []).find((r) => /icon/i.test(`${r.name ?? ''}`) && r.url);
    if (icons?.url) {
      try {
        const z = await fetch(icons.url, { headers });
        if (z.ok) {
          const zf = 'data/maritime/aid-icons.zip';
          writeFileSync(zf, Buffer.from(await z.arrayBuffer()));
          console.log(`   icon pack files: ${execFileSync('unzip', ['-Z1', zf], { encoding: 'utf8' }).split('\n').filter(Boolean).slice(0, 80).join(', ')}`);
        } else console.log(`   icon pack: HTTP ${z.status}`);
      } catch (e) { console.log(`   icon pack: ${e instanceof Error ? e.message : String(e)}`); }
    }
  } catch (e) { console.log(`${pkg.title}: ${e instanceof Error ? e.message : String(e)}`); failed++; }
}
process.exit(failed === 0 ? 0 : 1);
