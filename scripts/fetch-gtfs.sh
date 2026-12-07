#!/usr/bin/env bash
#
# Downloads TfNSW static GTFS feeds and unzips each into data/gtfs/<name>.
#
# Usage:
#   export TFNSW_API_KEY="your key"
#   bash scripts/fetch-gtfs.sh            # default: the Complete bundle (one download, widest coverage)
#   bash scripts/fetch-gtfs.sh modes      # per-mode "For Realtime" bundles (match the realtime feeds)
#   bash scripts/fetch-gtfs.sh regional   # NSW TrainLink and regional buses (mostly outside Sydney)
#
# Notes:
# - Works with the macOS default bash (3.2), so it avoids newer bash features.
# - The key is read from the environment only and is never printed.
# - TfNSW allows 5 requests per second and 60,000 per day on the default plan.
#   Static feeds only change daily, so run this at most once a day.
# - Endpoints are listed in docs/tfnsw-data-sources.md. Feeds marked UNVERIFIED there may fail.
#   A failed feed is reported and skipped, the others still download.

set -euo pipefail

# TFNSW_BASE can be overridden for testing against a local server. Leave it unset normally.
BASE="${TFNSW_BASE:-https://api.transport.nsw.gov.au}"
MODE="${1:-complete}"
OUT_RAW="data/raw"
OUT_GTFS="data/gtfs"

if [ -z "${TFNSW_API_KEY:-}" ]; then
  echo "Error: set TFNSW_API_KEY first, for example: export TFNSW_API_KEY=\"your key\"" >&2
  exit 1
fi

# Each entry is "name|path". The name becomes the folder name and the id prefix in the compiled timetable.
case "$MODE" in
  complete)
    FEEDS=(
      "complete|/v1/publictransport/timetables/complete/gtfs"
    )
    ;;
  modes)
    FEEDS=(
      "sydneytrains|/v1/gtfs/schedule/sydneytrains"
      "metro|/v2/gtfs/schedule/metro"
      "buses|/v1/gtfs/schedule/buses"
      "ferries|/v1/gtfs/schedule/ferries/sydneyferries"
      "lightrail-cbdse|/v1/gtfs/schedule/lightrail/cbdandsoutheast"
      "lightrail-innerwest|/v1/gtfs/schedule/lightrail/innerwest"
    )
    ;;
  regional)
    FEEDS=(
      "nswtrains|/v1/gtfs/schedule/nswtrains"
      "regionbuses|/v1/gtfs/schedule/regionbuses"
    )
    ;;
  *)
    echo "Unknown mode \"$MODE\". Use: complete, modes or regional." >&2
    exit 1
    ;;
esac

mkdir -p "$OUT_RAW" "$OUT_GTFS"
FAILED=""

fetch_one() {
  local name="$1"
  local path="$2"
  local zip="$OUT_RAW/$name.zip"
  local code

  echo "-> $name  ($BASE$path)"

  # -L follows redirects, -sS is quiet but shows errors, -w prints the HTTP status after the download.
  code=$(curl -sSL --retry 2 --retry-delay 2 \
    -H "Authorization: apikey $TFNSW_API_KEY" \
    -o "$zip" -w '%{http_code}' "$BASE$path" || echo "000")

  if [ "$code" != "200" ]; then
    echo "   FAILED: HTTP $code" >&2
    # A short text body usually explains the problem (bad key, dataset not added to your application).
    if [ -f "$zip" ] && [ "$(wc -c < "$zip")" -lt 600 ]; then
      echo "   Response: $(tr -d '\r' < "$zip" | head -c 300)" >&2
    fi
    rm -f "$zip"
    FAILED="$FAILED $name"
    return 0
  fi

  if ! unzip -tq "$zip" >/dev/null 2>&1; then
    echo "   FAILED: the download is not a valid zip. File type: $(file -b "$zip")" >&2
    FAILED="$FAILED $name"
    return 0
  fi

  rm -rf "${OUT_GTFS:?}/$name"
  unzip -q "$zip" -d "$OUT_GTFS/$name"

  if [ ! -f "$OUT_GTFS/$name/stop_times.txt" ]; then
    echo "   WARNING: no stop_times.txt found in $OUT_GTFS/$name (zip may contain a subfolder)" >&2
    FAILED="$FAILED $name"
    return 0
  fi

  echo "   OK: $(du -sh "$zip" | cut -f1) zip, $(du -sh "$OUT_GTFS/$name" | cut -f1) unzipped"
  # Stay well under the 5 requests per second limit.
  sleep 1
}

for entry in "${FEEDS[@]}"; do
  fetch_one "${entry%%|*}" "${entry#*|}"
done

echo
if [ -n "$FAILED" ]; then
  echo "Finished with failures:$FAILED" >&2
  echo "Check that each dataset is added to your application in the Open Data Hub (API Management)." >&2
  exit 1
fi

echo "All feeds downloaded. Folders in $OUT_GTFS:"
ls -1 "$OUT_GTFS"
