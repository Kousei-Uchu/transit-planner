#!/usr/bin/env bash
#
# Downloads OpenStreetMap coastline, rivers and lakes around Sydney from the public Overpass API into data/osm-water/ (v189), for boating.
#   bash scripts/fetch-water.sh
# One request at a time with a pause. Tiles already on disk are skipped, so it can be re-run. NOT tested against the real Overpass API.
# Data (c) OpenStreetMap contributors, ODbL.
set -uo pipefail
cd "$(dirname "$0")/.."
BBOX="${BBOX:--34.15 150.75 -33.4 151.4}"
SERVER="${OVERPASS_URL:-https://overpass-api.de/api/interpreter}"
OUT=data/osm-water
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
  q="[out:json][timeout:180];(way[\"natural\"=\"coastline\"]($box);way[\"natural\"=\"water\"]($box);rel[\"natural\"=\"water\"]($box);way[\"waterway\"=\"riverbank\"]($box););out body;>;out body qt;"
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
