#!/usr/bin/env bash
#
# Downloads the cycleways, paths and tracks for Greater Sydney that scripts/fetch-roads.sh leaves out (v188), for cycling routes, from the public Overpass API, in 0.2 degree
# tiles, into data/osm-paths/. Footways are taken only where bikes are allowed. Tiles already on disk are skipped, so it can be re-run.
#
#   bash scripts/fetch-cycle-paths.sh                                   # Greater Sydney
#   BBOX="-33.95 151.15 -33.80 151.30" bash scripts/fetch-cycle-paths.sh   # south west north east, a quick small test
#
# One request at a time with a pause. Expect 15 to 45 minutes. Data (c) OpenStreetMap contributors, ODbL.
# NOT tested against the real Overpass API (the build environment cannot reach it); a failed tile is reported and skipped.
set -uo pipefail
cd "$(dirname "$0")/.."
BBOX="${BBOX:--34.2 150.2 -33.4 151.4}"
SERVER="${OVERPASS_URL:-https://overpass-api.de/api/interpreter}"
OUT=data/osm-paths
mkdir -p "$OUT"
read -r S W N E <<< "$BBOX"
# Tiles are 0.2 degrees (v190), a quarter as many requests, on a fixed grid, counted in whole tenths so nothing drifts (v160 fix: the first version stepped from the
# raw box corner and rounded, so a box that was not on the grid skipped whole columns of tiles).
ok=0; failed=0; skipped=0
tiles=$(awk -v s="$S" -v w="$W" -v n="$N" -v e="$E" 'function down(x){v=int(x); if(v>x)v--; return v} BEGIN{
  s0=2*down(s*5+0.0001); w0=2*down(w*5+0.0001);
  n1=-down(-n*10+0.0001); e1=-down(-e*10+0.0001);
  for(a=s0;a<n1;a+=2)for(b=w0;b<e1;b+=2)printf "%.1f %.1f\n",a/10,b/10}')
while read -r a b; do
  [ -n "$a" ] || continue
  file="$OUT/big-${a}_${b}.json"
  if [ -s "$file" ]; then skipped=$((skipped+1)); continue; fi
  a2=$(awk -v x="$a" 'BEGIN{printf "%.1f",x+0.2}'); b2=$(awk -v x="$b" 'BEGIN{printf "%.1f",x+0.2}')
  box="$a,$b,$a2,$b2"
  q="[out:json][timeout:180];(way[\"highway\"~\"^(cycleway|path|track|pedestrian)\$\"]($box);way[\"highway\"=\"footway\"][\"bicycle\"~\"^(yes|designated)\$\"]($box););out body;>;out body qt;"
  done_tile=0
  for attempt in 1 2 3 4 5; do
    code=$(curl -s --max-time 300 -A "transit-planner-personal/0.1" --data-urlencode "data=$q" -o "$file.tmp" -w '%{http_code}' "$SERVER")
    if [ "$code" = "200" ] && head -c 1 "$file.tmp" | grep -q '{' && ! grep -q '"remark": *"runtime error' "$file.tmp"; then
      mv "$file.tmp" "$file"; done_tile=1; break
    fi
    [ "$attempt" = "5" ] && break
    wait=$((attempt * ${RETRY_SECONDS:-30}))
    echo "tile $a,$b: server answered $code, waiting ${wait}s (try $attempt of 5)"
    sleep "$wait"
  done
  rm -f "$file.tmp"
  if [ "$done_tile" = "1" ]; then ok=$((ok+1)); echo "tile $a,$b ok ($(du -h "$file" | cut -f1))"; else failed=$((failed+1)); echo "tile $a,$b FAILED (last answer $code). Run the script again later: finished tiles are skipped."; fi
  sleep "${PAUSE_SECONDS:-10}"
done <<< "$tiles"
echo "Done: $ok downloaded, $skipped already there, $failed failed. Total $(du -sh "$OUT" | cut -f1)."
[ "$failed" = "0" ]
