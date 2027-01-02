#!/usr/bin/env bash
#
# Cycle paths and water from one Geofabrik file instead of many Overpass queries (v191), after the public servers proved unreliable.
#   brew install osmium-tool
#   bash scripts/extract-osm.sh        # then: npm run build-cyclegraph && npm run build-watergrid
# Downloads New South Wales once (about 260 MB) into data/. Delete that file to fetch a newer one.
# Data (c) OpenStreetMap contributors, ODbL; extract by Geofabrik.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v osmium >/dev/null || { echo "osmium is not installed: brew install osmium-tool, then run this again"; exit 1; }
URL="https://download.geofabrik.de/australia-oceania/australia/new-south-wales/new-south-wales-latest.osm.pbf"
PBF="${PBF:-data/new-south-wales-latest.osm.pbf}"
mkdir -p data/osm-paths data/osm-water
if [ ! -s "$PBF" ]; then
  echo "Downloading New South Wales (about 260 MB)..."
  curl -fL --retry 3 -o "$PBF.tmp" "$URL"
  mv "$PBF.tmp" "$PBF"
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Cutting out Greater Sydney..."
# west,south,east,north, the same boxes as the Overpass scripts. "smart" keeps lakes and rivers whole across the edge.
osmium extract --strategy smart -b 150.2,-34.2,151.4,-33.4 "$PBF" -o "$tmp/sydney.osm.pbf"
osmium extract --strategy smart -b 150.75,-34.15,151.4,-33.4 "$PBF" -o "$tmp/waters.osm.pbf"
osmium tags-filter "$tmp/sydney.osm.pbf" w/highway=cycleway,path,track,pedestrian,footway -o "$tmp/paths.opl"
osmium tags-filter "$tmp/waters.osm.pbf" w/natural=coastline,water w/waterway=riverbank r/natural=water -o "$tmp/water.opl"

# Car parks for drive then walk (v200).
osmium tags-filter "$tmp/sydney.osm.pbf" nwr/amenity=parking -o "$tmp/parking.osm.pbf"
osmium export "$tmp/parking.osm.pbf" -f geojsonseq -x print_record_separator=false --geometry-types=point,polygon -o "$tmp/parking.geojsonseq"
npx tsx tools/bench/src/build-carparks.ts "$tmp/parking.geojsonseq" data/carparks.json

npx tsx tools/bench/src/opl-to-tiles.ts "$tmp/paths.opl" data/osm-paths/extract.json paths
npx tsx tools/bench/src/opl-to-tiles.ts "$tmp/water.opl" data/osm-water/extract.json
