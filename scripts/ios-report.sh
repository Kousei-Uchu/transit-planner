#!/usr/bin/env bash
# One command on the Mac (v211): checks, builds, runs the simulator tests, takes screenshots, and zips it all to the Desktop.
#   bash scripts/ios-report.sh              everything
#   bash scripts/ios-report.sh --shots      screenshots and build only (quicker)
# Zips are kept under 28 MB each. Failures do not stop it: they are what the report is for.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT="$(pwd)"
OUT="${REPORT_OUT:-$HOME/Desktop}"
LIMIT="${REPORT_LIMIT:-27000000}"
STAMP="$(date +%Y%m%d-%H%M)"
WORK="$(mktemp -d)"
S="$WORK/report"
mkdir -p "$S/screenshots" "$S/logs"
SUMMARY="$S/summary.txt"
say() { echo "$*" | tee -a "$SUMMARY"; }

# step NAME COMMAND...: runs it, keeps the whole log, records pass or fail.
step() {
  local name="$1"; shift
  echo ">>> $name"
  if "$@" >"$S/logs/$name.log" 2>&1; then say "PASS  $name"; return 0; fi
  say "FAIL  $name"
  grep -E "error:|Error:|✘|✗|failed" "$S/logs/$name.log" | sort -u | head -60 >>"$SUMMARY"
  return 1
}

say "transit-planner report $STAMP"
say "$(grep -m1 '^Last updated' STATUS.md)"
command -v xcodebuild >/dev/null 2>&1 || { echo "This needs a Mac with Xcode."; exit 1; }
say "$(xcodebuild -version | tr '\n' ' ')"
for f in timetable walkgraph roadgraph cyclegraph watergrid; do
  if [ -f "data/$f.bin" ]; then say "data: $f.bin $(wc -c <"data/$f.bin" | tr -d ' ') bytes"; else say "data: $f.bin missing"; fi
done

if [ "${1:-}" != "--shots" ]; then
  step typecheck npm run typecheck
  step unit npm test
fi
step prep bash apps/ios/scripts/prep.sh || say "prep failed: the build below may use an old project."

# The walks behind the screenshots, worked out on the real data (v217). --jitless is nearer the iPhone's JavaScript speed.
walk_check() {
  npx esbuild tools/bench/src/check-guided-walk.ts --bundle --platform=node --format=cjs --outfile="$WORK/walk-check.cjs" --log-level=warning &&
    node --jitless --max-old-space-size=4096 "$WORK/walk-check.cjs"
}
if [ -f data/timetable.bin ] && [ -f data/walkgraph.bin ]; then
  step walk-check walk_check && { say "--- walk check"; cat "$S/logs/walk-check.log" | tee -a "$SUMMARY"; }
fi

SIM="$(xcrun simctl list devices available | grep -m1 -E '^ +iPhone' | grep -oE '[0-9A-F-]{36}')"
[ -n "$SIM" ] || { say "No iPhone simulator is installed."; }
xcrun simctl boot "$SIM" >/dev/null 2>&1
xcrun simctl bootstatus "$SIM" >/dev/null 2>&1
# Stand at Central, with a tidy status bar.
xcrun simctl location "$SIM" set -33.8830,151.2067 >/dev/null 2>&1 || say "Could not set the simulator position."
xcrun simctl status_bar "$SIM" override --time 9:41 --batteryLevel 100 >/dev/null 2>&1

xc() {
  (cd "$ROOT/apps/ios" && xcodebuild test -project TransitPlanner.xcodeproj -destination "id=$SIM" \
    -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO "$@")
}
export TEST_RUNNER_SHOTS_DIR="$S/screenshots"
step screenshots xc -scheme TransitPlannerUI -only-testing:TransitPlannerUITests/ScreenshotTests
unset TEST_RUNNER_SHOTS_DIR
if [ "${1:-}" != "--shots" ]; then
  step swift-unit-tests xc -scheme TransitPlanner
  step screen-tests xc -scheme TransitPlannerUI -resultBundlePath "$WORK/ui.xcresult"
  xcrun xcresulttool get test-results summary --path "$WORK/ui.xcresult" >"$S/logs/screen-tests-summary.json" 2>/dev/null
fi
xcrun simctl status_bar "$SIM" clear >/dev/null 2>&1

count="$(find "$S/screenshots" -name '*.png' | wc -l | tr -d ' ')"
say "screenshots: $count"
[ -f "$S/screenshots/notes.txt" ] && { say "--- screenshot notes"; cat "$S/screenshots/notes.txt" | tee -a "$SUMMARY"; echo >>"$SUMMARY"; }

# Smaller pictures, still sharp enough to read.
if command -v sips >/dev/null 2>&1; then
  for p in "$S"/screenshots/*.png; do
    [ -f "$p" ] && sips -s format jpeg -s formatOptions 80 "$p" --out "${p%.png}.jpg" >/dev/null 2>&1 && rm "$p"
  done
fi
# Logs can be very large; the end and every error line are what matter.
for log in "$S"/logs/*.log; do
  [ -f "$log" ] || continue
  if [ "$(wc -c <"$log")" -gt 3000000 ]; then
    { grep -E "error:|warning: unre|failed" "$log" | head -500; echo "--- end of log"; tail -c 1500000 "$log"; } >"$log.cut"
    mv "$log.cut" "$log"
  fi
done
# The TfNSW key must never leave this Mac.
if [ -n "${TFNSW_API_KEY:-}" ]; then
  find "$S" -type f \( -name '*.log' -o -name '*.txt' -o -name '*.json' \) -exec env K="$TFNSW_API_KEY" perl -pi -e 's/\Q$ENV{K}\E/[key removed]/g' {} +
fi

# Fill one zip after another, each under the limit (counted before compression, so always safe).
mkdir -p "$OUT"
part=1; size=0
: >"$WORK/list"
flush() {
  [ -s "$WORK/list" ] || return 0
  (cd "$S" && zip -q "$OUT/transit-report-$STAMP-$part.zip" -@ <"$WORK/list") && echo "Saved $OUT/transit-report-$STAMP-$part.zip"
  part=$((part + 1)); size=0; : >"$WORK/list"
}
while IFS= read -r f; do
  n="$(wc -c <"$S/$f" | tr -d ' ')"
  [ $((size + n)) -gt "$LIMIT" ] && flush
  echo "$f" >>"$WORK/list"; size=$((size + n))
done < <(cd "$S" && { echo summary.txt; find screenshots logs -type f | sort; })
flush
rm -rf "$WORK"
