#!/usr/bin/env bash
# Gets the SwiftUI app ready to open in Xcode (docs/ios-native-swiftui.md section 5.3). Needs a Mac with Xcode and
# XcodeGen (brew install xcodegen). Run from anywhere: bash apps/ios/scripts/prep.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(cd ../.. && pwd)"

(cd "$ROOT" && npm run --silent build-bridge)
mkdir -p TransitPlanner/Resources Golden
cp "$ROOT/packages/bridge/dist/engine-bridge.js" TransitPlanner/Resources/
cp "$ROOT/packages/bridge/golden/v1/cases.json" "$ROOT/packages/bridge/golden/v1/fixture-timetable.bin" Golden/

# The nightly timetable if it has been downloaded (npm run fetch-timetable), else the copy kept for the old React Native app.
TT="$ROOT/data/timetable.bin"
[ -f "$TT" ] || TT="$ROOT/apps/mobile/assets/timetable.bin"
[ -f "$TT" ] || { echo "No timetable.bin: run npm run fetch-timetable first"; exit 1; }
cp "$TT" TransitPlanner/Resources/timetable.bin
echo "Timetable: $TT ($(du -h "$TT" | cut -f1))"

# Route shapes for the data browser maps (v136). Only the file written with the timetable just copied: another build's would not fit.
SH="${TT%.bin}.shapes.json"
rm -f TransitPlanner/Resources/timetable.shapes.json
if [ -f "$SH" ]; then cp "$SH" TransitPlanner/Resources/timetable.shapes.json; echo "Route shapes: $SH ($(du -h "$SH" | cut -f1))"; else echo "No $SH: the data browser maps will join stops with straight lines."; fi

# The on-device walking graph, if there is one (optional: without it the app has no walking directions).
WG="$ROOT/data/walkgraph.bin"
if [ -f "$WG" ]; then cp "$WG" TransitPlanner/Resources/walkgraph.bin; echo "Walking graph: $WG ($(du -h "$WG" | cut -f1))"; else echo "No data/walkgraph.bin: the app will have no walking directions."; fi

# The driving road graph, if there is one (npm run build-roadgraph). Optional.
RG="$ROOT/data/roadgraph.bin"
rm -f TransitPlanner/Resources/roadgraph.bin
if [ -f "$RG" ]; then cp "$RG" TransitPlanner/Resources/roadgraph.bin; echo "Road graph: $RG ($(du -h "$RG" | cut -f1))"; else echo "No data/roadgraph.bin: no driving routes."; fi

# The cycling road file, if there is one (npm run build-cyclegraph). Optional.
CG="$ROOT/data/cyclegraph.bin"
rm -f TransitPlanner/Resources/cyclegraph.bin
if [ -f "$CG" ]; then cp "$CG" TransitPlanner/Resources/cyclegraph.bin; echo "Cycling graph: $CG ($(du -h "$CG" | cut -f1))"; else echo "No data/cyclegraph.bin: no cycling routes."; fi

# Car parks for drive then walk (npm run extract-osm). Optional.
CP="$ROOT/data/carparks.json"
rm -f TransitPlanner/Resources/carparks.json
if [ -f "$CP" ]; then cp "$CP" TransitPlanner/Resources/carparks.json; echo "Car parks: $CP ($(du -h "$CP" | cut -f1))"; else echo "No data/carparks.json: drive then walk uses station car parks only."; fi

# The water file for boating, if there is one (npm run build-watergrid). Optional.
WT="$ROOT/data/watergrid.bin"
rm -f TransitPlanner/Resources/watergrid.bin
if [ -f "$WT" ]; then cp "$WT" TransitPlanner/Resources/watergrid.bin; echo "Water file: $WT ($(du -h "$WT" | cut -f1))"; else echo "No data/watergrid.bin: no boat routes."; fi

command -v xcodegen >/dev/null || { echo "XcodeGen is not installed: brew install xcodegen, then run this again"; exit 1; }
xcodegen generate
echo "Open apps/ios/TransitPlanner.xcodeproj in Xcode."
