#!/usr/bin/env bash
#
# Outlines of the parks a learner may not drive in (v198), from OpenStreetMap. One small request.
#   npm run fetch-parks     # then: npm run build-roadgraph && bash apps/ios/scripts/prep.sh
# Data (c) OpenStreetMap contributors, ODbL.
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER="${SERVER:-https://overpass-api.de/api/interpreter}"
mkdir -p data
box="-34.0,150.95,-33.75,151.25"
names='^(Parramatta Park|Moore Park|Centennial Park)$'
q="[out:json][timeout:120];(way[\"leisure\"=\"park\"][\"name\"~\"$names\"]($box);rel[\"leisure\"=\"park\"][\"name\"~\"$names\"]($box););out geom;"
if ! curl -fsS --retry 3 --max-time 180 -A "transit-planner-personal/0.1" --data-urlencode "data=$q" "$SERVER" -o data/parks.json.tmp; then
  rm -f data/parks.json.tmp
  echo "The server did not answer. Try again later, or set SERVER to another Overpass address." >&2
  exit 1
fi
mv data/parks.json.tmp data/parks.json
echo "Saved data/parks.json. Names found:"
grep -o '"name": *"[^"]*"' data/parks.json | sort | uniq -c || echo "  none"
