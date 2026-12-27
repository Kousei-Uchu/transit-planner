#!/usr/bin/env bash
#
# Builds the Sydney timetable from scratch: download per-mode GTFS, compile, pack, sanity-check.
# Used by the nightly GitHub Action (.github/workflows/nightly-timetable.yml) and runnable by hand.
#
#   export TFNSW_API_KEY="your key"
#   bash scripts/build-timetable.sh            # writes data/timetable.json, .shapes.json, .bin
#   SKIP_DOWNLOAD=1 bash scripts/build-timetable.sh   # reuse data/gtfs/* already on disk
#
# Fails (non-zero) if the result looks wrong, so a bad night never replaces a good published file.
set -euo pipefail
cd "$(dirname "$0")/.."

MODE_DIRS="data/gtfs/sydneytrains data/gtfs/metro data/gtfs/buses data/gtfs/ferries data/gtfs/lightrail-cbdse data/gtfs/lightrail-innerwest data/gtfs/nswtrains"
# Lower bounds, well under the 7 Dec 2026 real run (189,002 trips, 32,851 stops, 12,506 patterns, 24.5 MB bin).
MIN_TRIPS=150000; MIN_STOPS=25000; MIN_PATTERNS=9000; MIN_BIN_BYTES=15000000; MAX_BIN_BYTES=80000000

if [ "${SKIP_DOWNLOAD:-0}" != "1" ]; then
  bash scripts/fetch-gtfs.sh modes
  # v124 (X4): regional feeds. NSW TrainLink is required below; regional buses are optional until their download has been seen to work.
  bash scripts/fetch-gtfs.sh regional || echo "Warning: a regional feed failed to download" >&2
fi

dirs=""
for d in $MODE_DIRS; do
  if [ -d "$d" ]; then dirs="$dirs $d"; else echo "Error: missing $d (a per-mode download failed)" >&2; exit 1; fi
done
if [ -f data/gtfs/regionbuses/stop_times.txt ]; then
  dirs="$dirs data/gtfs/regionbuses"
else
  echo "Warning: building without regional buses" >&2
fi
# shellcheck disable=SC2086
npm run compile-gtfs -- --out data/timetable.json $dirs | tee data/compile.log
npm run pack-timetable -- data/timetable.json data/timetable.bin

# Sanity checks on the compile summary line and the packed file.
summary=$(grep -E '^\{"stops":' data/compile.log | tail -1)
[ -n "$summary" ] || { echo "Error: no compile summary found" >&2; exit 1; }
num() { echo "$summary" | sed -E "s/.*\"$1\":([0-9]+).*/\1/"; }
stops=$(num stops); patterns=$(num patterns); trips=$(num trips)
size=$(wc -c < data/timetable.bin | tr -d ' ')
echo "stops=$stops patterns=$patterns trips=$trips bin=$size bytes"
[ "$trips" -ge "$MIN_TRIPS" ]       || { echo "Error: only $trips trips (min $MIN_TRIPS)" >&2; exit 1; }
[ "$stops" -ge "$MIN_STOPS" ]       || { echo "Error: only $stops stops (min $MIN_STOPS)" >&2; exit 1; }
[ "$patterns" -ge "$MIN_PATTERNS" ] || { echo "Error: only $patterns patterns (min $MIN_PATTERNS)" >&2; exit 1; }
[ "$size" -ge "$MIN_BIN_BYTES" ] && [ "$size" -le "$MAX_BIN_BYTES" ] || { echo "Error: timetable.bin size $size outside $MIN_BIN_BYTES..$MAX_BIN_BYTES" >&2; exit 1; }
[ -s data/timetable.shapes.json ]   || { echo "Error: no route shapes file" >&2; exit 1; }
echo "Timetable OK."
