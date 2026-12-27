#!/usr/bin/env bash
#
# Downloads OpenStreetMap walkable ways for Greater Sydney from the public Overpass API, in 0.1 degree tiles
# (about 96 requests), into data/osm/tile-<south>_<west>.json. Tiles already on disk are skipped, so it can be re-run.
#
#   bash scripts/fetch-osm.sh              # the Greater Sydney box (walking only; the timetable covers more since v124)
#   BBOX="-33.95 151.15 -33.80 151.30" bash scripts/fetch-osm.sh   # south west north east, for a quick small test
#
# Be polite: one request at a time with a pause. Expect 10 to 40 minutes. Data (c) OpenStreetMap contributors, ODbL.
# Not tested against the real Overpass API (the build environment cannot reach it); a failed tile is reported and skipped.
set -uo pipefail
cd "$(dirname "$0")/.."
BBOX="${BBOX:--34.2 150.2 -33.4 151.4}"
SERVER="${OVERPASS_URL:-https://overpass-api.de/api/interpreter}"
OUT=data/osm
mkdir -p "$OUT"
read -r S W N E <<< "$BBOX"
STEP=0.1
ok=0; failed=0; skipped=0
tiles=$(awk -v s="$S" -v w="$W" -v n="$N" -v e="$E" -v st="$STEP" 'BEGIN{for(a=s;a<n-1e-9;a+=st)for(b=w;b<e-1e-9;b+=st)printf "%.1f %.1f\n",a,b}')
while read -r a b; do
  [ -n "$a" ] || continue
  file="$OUT/tile-${a}_${b}.json"
  if [ -s "$file" ]; then skipped=$((skipped+1)); continue; fi
  a2=$(awk -v x="$a" -v s="$STEP" 'BEGIN{printf "%.1f",x+s}'); b2=$(awk -v x="$b" -v s="$STEP" 'BEGIN{printf "%.1f",x+s}')
  box="$a,$b,$a2,$b2"
  q="[out:json][timeout:180];(way[\"highway\"][\"highway\"!~\"^(motorway|motorway_link|proposed|construction|raceway|bus_guideway|elevator|corridor)\$\"][\"foot\"!=\"no\"][\"access\"!=\"no\"]($box);way[\"railway\"=\"platform\"]($box);way[\"public_transport\"=\"platform\"]($box););(._;>;);out body qt;"
  done_tile=0
  for attempt in 1 2 3; do
    if curl -sf --max-time 240 -A "transit-planner-personal/0.1" --data-urlencode "data=$q" "$SERVER" -o "$file.tmp" && head -c 1 "$file.tmp" | grep -q '{'; then
      mv "$file.tmp" "$file"; done_tile=1; break
    fi
    rm -f "$file.tmp"; sleep $((attempt * 15))
  done
  if [ "$done_tile" = 1 ]; then ok=$((ok+1)); echo "tile $a,$b ok ($(wc -c < "$file" | tr -d ' ') bytes)"; else failed=$((failed+1)); echo "tile $a,$b FAILED" >&2; fi
  sleep 3
done <<< "$tiles"
echo "Done: $ok downloaded, $skipped already there, $failed failed. Re-run to retry failed tiles."
[ "$failed" -eq 0 ]
