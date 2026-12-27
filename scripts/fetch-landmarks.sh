#!/usr/bin/env bash
#
# Downloads walking landmarks for Greater Sydney from the public Overpass API (v83, question Q34 answered "defaults"):
# every station entrance, named parks, and named public buildings (town halls, libraries, places of worship, museums,
# stadiums, shopping centres). No shops or cafes. Same 0.1 degree tiles as fetch-osm.sh, into a separate folder,
# data/osm-landmarks/tile-<south>_<west>.json, so the walking tiles in data/osm are not fetched again. Tiles already on disk
# are skipped, so it can be re-run. Then: npm run build-walkgraph (it reads data/osm-landmarks when the folder exists).
#
#   bash scripts/fetch-landmarks.sh
#   BBOX="-33.95 151.15 -33.80 151.30" bash scripts/fetch-landmarks.sh   # south west north east, a quick small test
#
# Areas come with their outline (out geom), because a walker sees the edge of a park, not its middle.
# Be polite: one request at a time with a pause. Data (c) OpenStreetMap contributors, ODbL.
# Not tested against the real Overpass API (the build environment cannot reach it); a failed tile is reported and skipped.
set -uo pipefail
cd "$(dirname "$0")/.."
BBOX="${BBOX:--34.2 150.2 -33.4 151.4}"
SERVER="${OVERPASS_URL:-https://overpass-api.de/api/interpreter}"
OUT=data/osm-landmarks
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
  q="[out:json][timeout:180];(node[\"railway\"~\"^(train_station_entrance|subway_entrance)\$\"]($box);nwr[\"leisure\"=\"park\"][\"name\"]($box);nwr[\"amenity\"~\"^(townhall|library|place_of_worship)\$\"][\"name\"]($box);nwr[\"tourism\"=\"museum\"][\"name\"]($box);nwr[\"leisure\"=\"stadium\"][\"name\"]($box);nwr[\"shop\"=\"mall\"][\"name\"]($box););out geom tags qt;"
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
