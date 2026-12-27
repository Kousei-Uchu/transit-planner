#!/usr/bin/env bash
#
# Downloads the busways and bus guideways of Greater Sydney (v86) from the public Overpass API into
# data/osm-busways/busways.json, so the walk graph can mark where a footpath crosses one. The walking tiles (fetch-osm.sh) leave
# most of them out, because busways are usually tagged access=no. A few hundred ways at most, so it is one request.
# Skipped if the file is already there (delete it to fetch again). Then: npm run build-walkgraph (it reads data/osm-busways when it exists).
#
#   bash scripts/fetch-busways.sh
#   BBOX="-33.95 151.15 -33.80 151.30" bash scripts/fetch-busways.sh   # south west north east
#
# Data (c) OpenStreetMap contributors, ODbL. Not tested against the real Overpass API (the build environment cannot reach it).
set -uo pipefail
cd "$(dirname "$0")/.."
BBOX="${BBOX:--34.2 150.2 -33.4 151.4}"
SERVER="${OVERPASS_URL:-https://overpass-api.de/api/interpreter}"
OUT=data/osm-busways
FILE="$OUT/busways.json"
mkdir -p "$OUT"
if [ -s "$FILE" ]; then echo "$FILE is already there (delete it to fetch again)."; exit 0; fi
read -r S W N E <<< "$BBOX"
q="[out:json][timeout:240];(way[\"highway\"~\"^(busway|bus_guideway)\$\"]($S,$W,$N,$E););(._;>;);out body qt;"
for attempt in 1 2 3; do
  if curl -sf --max-time 300 -A "transit-planner-personal/0.1" --data-urlencode "data=$q" "$SERVER" -o "$FILE.tmp" && head -c 1 "$FILE.tmp" | grep -q '{'; then
    mv "$FILE.tmp" "$FILE"; echo "Done: $(wc -c < "$FILE" | tr -d ' ') bytes in $FILE."; exit 0
  fi
  rm -f "$FILE.tmp"; sleep $((attempt * 15))
done
echo "FAILED after 3 tries. Re-run to retry." >&2
exit 1
