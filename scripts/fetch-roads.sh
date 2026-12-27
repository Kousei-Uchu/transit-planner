#!/usr/bin/env bash
#
# Downloads OpenStreetMap drivable roads and turn restrictions for Greater Sydney from the public Overpass API, in 0.1 degree
# tiles, into data/osm-roads/tile-<south>_<west>.json (M10k step 1, v160). Unlike scripts/fetch-osm.sh this KEEPS motorways and
# drops footways, paths and steps. Tiles already on disk are skipped, so it can be re-run.
#
#   bash scripts/fetch-roads.sh                                   # Greater Sydney
#   BBOX="-33.95 151.15 -33.80 151.30" bash scripts/fetch-roads.sh   # south west north east, a quick small test
#
# One request at a time with a pause. Expect 15 to 45 minutes. Data (c) OpenStreetMap contributors, ODbL.
# NOT tested against the real Overpass API (the build environment cannot reach it); a failed tile is reported and skipped.
set -uo pipefail
cd "$(dirname "$0")/.."
BBOX="${BBOX:--34.2 150.2 -33.4 151.4}"
SERVER="${OVERPASS_URL:-https://overpass-api.de/api/interpreter}"
OUT=data/osm-roads
mkdir -p "$OUT"
read -r S W N E <<< "$BBOX"
# Tiles sit on a fixed 0.1 degree grid, counted in whole tenths so nothing drifts (v160 fix: the first version stepped from the
# raw box corner and rounded, so a box that was not on the grid skipped whole columns of tiles).
ok=0; failed=0; skipped=0
tiles=$(awk -v s="$S" -v w="$W" -v n="$N" -v e="$E" 'BEGIN{
  s0=int(s*10); if (s0>s*10) s0--; w0=int(w*10); if (w0>w*10) w0--;
  n1=int(n*10); if (n1<n*10) n1++; e1=int(e*10); if (e1<e*10) e1++;
  for(a=s0;a<n1;a++)for(b=w0;b<e1;b++)printf "%.1f %.1f\n",a/10,b/10}')
while read -r a b; do
  [ -n "$a" ] || continue
  file="$OUT/tile-${a}_${b}.json"
  if [ -s "$file" ]; then skipped=$((skipped+1)); continue; fi
  a2=$(awk -v x="$a" 'BEGIN{printf "%.1f",x+0.1}'); b2=$(awk -v x="$b" 'BEGIN{printf "%.1f",x+0.1}')
  box="$a,$b,$a2,$b2"
  q="[out:json][timeout:180];(way[\"highway\"][\"highway\"!~\"^(footway|path|steps|pedestrian|cycleway|bridleway|corridor|elevator|proposed|construction|raceway|bus_guideway|platform|escape|rest_area|services)\$\"][\"access\"!~\"^(no|private)\$\"]($box);rel[\"type\"=\"restriction\"]($box););out body;>;out body qt;"
  done_tile=0
  for attempt in 1 2 3; do
    if curl -sf --max-time 300 -A "transit-planner-personal/0.1" --data-urlencode "data=$q" "$SERVER" -o "$file.tmp" && head -c 1 "$file.tmp" | grep -q '{'; then
      mv "$file.tmp" "$file"; done_tile=1; break
    fi
    sleep $((attempt * 15))
  done
  rm -f "$file.tmp"
  if [ "$done_tile" = "1" ]; then ok=$((ok+1)); echo "tile $a,$b ok ($(du -h "$file" | cut -f1))"; else failed=$((failed+1)); echo "tile $a,$b FAILED"; fi
  sleep 5
done <<< "$tiles"
echo "Done: $ok downloaded, $skipped already there, $failed failed. Total $(du -sh "$OUT" | cut -f1)."
[ "$failed" = "0" ]
