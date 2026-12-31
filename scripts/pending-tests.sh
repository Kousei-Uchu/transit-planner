#!/usr/bin/env bash
#
# Every check that could not be run while the code was written (no TfNSW key, no browser, no iPhone), in one command.
#
#   bash scripts/pending-tests.sh              # run everything that can run; skip what needs a key or URL you have not set
#   bash scripts/pending-tests.sh --quick      # only the checks that need no key, no network and no data
#   bash scripts/pending-tests.sh --no-phone   # leave out every check that needs your iPhone (the "iPhone 11" list at the end)
#   Flags can be combined: bash scripts/pending-tests.sh --quick --no-phone
#   (--no-phone does not skip the iPhone app install and typecheck, which run on the computer; use SKIP_MOBILE=1 for that.)
#
# Optional environment variables (each unlocks more checks):
#   TFNSW_API_KEY   your TfNSW key. Unlocks: download per-mode feeds, compile, live feed match check, service alerts check, live proxy checks.
#   LIVE_URL        your deployed proxy, e.g. https://your-proxy.vercel.app/api/delays. Unlocks: deployed delays and alerts checks (alerts live next to it at .../api/alerts).
#   SKIP_MOBILE=1   skip installing and typechecking apps/mobile (large install).
#   SKIP_DOWNLOAD=1 reuse data/gtfs/<mode> folders already on disk instead of downloading again.
#
# Works with the macOS default bash (3.2). Writes the full output to pending-tests.log and prints a summary at the end.
# At the end it also saves pending-tests-results-<date-time>.zip in the project folder: the log, the summary, vehicle-raw/ and
# the other small outputs, ready to send. If your key text is found in any of them, no zip is written.
# The key is only read from the environment and is never printed.

cd "$(dirname "$0")/.." || exit 1
ROOT="$(pwd)"
LOG="$ROOT/pending-tests.log"
QUICK=0
NOPHONE=0
for arg in "$@"; do
  case "$arg" in
    --quick) QUICK=1 ;;
    --no-phone) NOPHONE=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (use --quick and/or --no-phone)"; exit 2 ;;
  esac
done
: > "$LOG"

PASSED=""; FAILED=""; SKIPPED=""
NPASS=0; NFAIL=0; NSKIP=0

say() { printf '%s\n' "$*"; }

# step "label" command...   Runs the command, records pass or fail, and carries on either way.
step() {
  local label="$1"; shift
  printf '\n=== %s\n' "$label" >> "$LOG"
  printf '%-62s' "$label"
  if "$@" >> "$LOG" 2>&1; then
    say "PASS"; PASSED="$PASSED\n  $label"; NPASS=$((NPASS + 1))
  else
    say "FAIL  (see pending-tests.log)"; FAILED="$FAILED\n  $label"; NFAIL=$((NFAIL + 1))
  fi
}
skip() {
  printf '%-62s%s\n' "$1" "SKIP  ($2)"
  SKIPPED="$SKIPPED\n  $1 ($2)"; NSKIP=$((NSKIP + 1))
}

# ---------------------------------------------------------------------------
# A. Needs nothing but Node (about a minute)
# ---------------------------------------------------------------------------
say "A. Code checks"
step "npm install (root)"                       npm install --no-audit --no-fund
step "Unit tests (all packages, proxy included)" npm test
step "Typecheck (engine, compiler, bench, app-core, realtime, fares, proxy, web)" npm run typecheck
step "npm audit (expect 0 vulnerabilities)"     npm audit
step "Web production build"                     npm run build-web
step "Synthetic benchmark incl. live re-plan"   npm run bench
step "Proxy bundles build (apps/proxy/api/delays.js and alerts.js)" npm run build-proxy

# The built proxy function answers a request, with no key and no network: it reads the protobuf fixture instead of TfNSW.
proxy_bundle_smoke() {
  FIXTURE_FILE="$ROOT/apps/proxy/test/fixtures/sample-trip-updates.pb" node --input-type=module -e "
    const { default: fn } = await import('$ROOT/apps/proxy/api/delays.js');
    const ok = await fn.fetch(new Request('http://x/api/delays?modes=metro&trips=T1,T2&date=20261207'));
    const body = await ok.json();
    if (ok.status !== 200 || !body.trips.T1 || body.trips.T2?.cancelled !== true) throw new Error('unexpected response ' + JSON.stringify(body));
    const bad = await fn.fetch(new Request('http://x/api/delays?modes=nope&trips=T1'));
    if (bad.status !== 400) throw new Error('bad input was not rejected');
    console.log('bundle ok');
  "
}
step "Built proxy function answers a request (fixture, no key)" proxy_bundle_smoke

# The built alerts function answers a request, with no key and no network: it reads the alerts protobuf fixture instead of TfNSW.
# (The fixture's dates are in December 2026, so only alerts with no end date are still active when this runs later.)
alerts_bundle_smoke() {
  ALERTS_FIXTURE_FILE="$ROOT/apps/proxy/test/fixtures/sample-alerts.pb" node --input-type=module -e "
    const { default: fn } = await import('$ROOT/apps/proxy/api/alerts.js');
    const res = await fn.fetch(new Request('http://x/api/alerts'));
    const body = await res.json();
    const ids = body.alerts.map((a) => a.id);
    if (res.status !== 200 || body.v !== 1 || !ids.includes('a2') || ids.includes('a5')) throw new Error('unexpected response ' + JSON.stringify(body));
    const post = await fn.fetch(new Request('http://x/api/alerts', { method: 'POST' }));
    if (post.status !== 405) throw new Error('POST was not refused');
    console.log('alerts bundle ok, ' + ids.length + ' alerts');
  "
}
step "Built alerts function answers a request (fixture, no key)" alerts_bundle_smoke

# The local dev server, end to end over HTTP.
proxy_http_smoke() {
  local port=8791 pid status
  FIXTURE_FILE="$ROOT/apps/proxy/test/fixtures/sample-trip-updates.pb" PORT=$port npx tsx apps/proxy/src/dev-server.ts > "$ROOT/.proxy-smoke.log" 2>&1 &
  pid=$!
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    curl -sf "http://127.0.0.1:$port/api/delays?modes=metro&trips=T1" > /tmp/proxy-smoke.json 2>/dev/null && break
    sleep 0.5
  done
  status=0
  grep -q '"T1"' /tmp/proxy-smoke.json || status=1
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
  rm -f "$ROOT/.proxy-smoke.log"
  return $status
}
step "Dev proxy answers over HTTP (fixture, no key)" proxy_http_smoke

# The same for /api/alerts: the dev server serves delays and alerts from one process.
alerts_http_smoke() {
  local port=8793 pid status
  FIXTURE_FILE="$ROOT/apps/proxy/test/fixtures/sample-trip-updates.pb" ALERTS_FIXTURE_FILE="$ROOT/apps/proxy/test/fixtures/sample-alerts.pb" PORT=$port npx tsx apps/proxy/src/dev-server.ts > "$ROOT/.alerts-smoke.log" 2>&1 &
  pid=$!
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    curl -sf "http://127.0.0.1:$port/api/alerts" > /tmp/alerts-smoke.json 2>/dev/null && break
    sleep 0.5
  done
  status=0
  grep -q '"a2"' /tmp/alerts-smoke.json || status=1
  curl -sf "http://127.0.0.1:$port/api/delays?modes=metro&trips=T1" | grep -q '"T1"' || status=1
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
  rm -f "$ROOT/.alerts-smoke.log"
  return $status
}
step "Dev proxy answers /api/alerts and /api/delays over HTTP (fixtures)" alerts_http_smoke

if [ "${SKIP_MOBILE:-0}" = "1" ] || [ "$QUICK" = "1" ]; then
  skip "iPhone app install and typecheck" "SKIP_MOBILE or --quick"
else
  step "iPhone app install (apps/mobile)"       npm --prefix apps/mobile install --legacy-peer-deps --no-audit --no-fund
  step "iPhone app typecheck"                   npm run typecheck-mobile
fi

# SwiftUI app (apps/ios): builds and runs the golden tests in the iPhone simulator. Needs macOS, Xcode and XcodeGen.
ios_simulator_tests() {
  local udid
  udid="$(xcrun simctl list devices available | grep -m1 -E '^ +iPhone' | grep -oE '[0-9A-F-]{36}')" || true
  [ -n "$udid" ] || { echo "No iPhone simulator found (Xcode > Settings > Platforms)"; return 1; }
  (cd apps/ios && xcodebuild test -project TransitPlanner.xcodeproj -scheme TransitPlanner \
    -destination "id=$udid" -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO -quiet)
}
if [ "$(uname)" != "Darwin" ] || ! command -v xcodebuild >/dev/null 2>&1; then
  skip "SwiftUI app: prepare, build and golden tests in the simulator" "needs macOS with Xcode"
elif ! command -v xcodegen >/dev/null 2>&1; then
  skip "SwiftUI app: prepare, build and golden tests in the simulator" "needs XcodeGen: brew install xcodegen"
else
  step "SwiftUI app: prepare (bridge script, timetable, golden cases, Xcode project)" bash apps/ios/scripts/prep.sh
  step "SwiftUI app: build and golden tests in the iPhone simulator (JavaScriptCore)" ios_simulator_tests
fi

if [ "$QUICK" = "1" ]; then
  say; say "Quick run: skipping everything that needs a key or data."
else
  # -------------------------------------------------------------------------
  # B. Needs your TfNSW key (downloads real data, about 5 to 10 minutes)
  # -------------------------------------------------------------------------
  say; say "B. Real TfNSW data (needs TFNSW_API_KEY)"
  MODE_DIRS="data/gtfs/sydneytrains data/gtfs/metro data/gtfs/buses data/gtfs/ferries data/gtfs/lightrail-cbdse data/gtfs/lightrail-innerwest"
  if [ -z "${TFNSW_API_KEY:-}" ]; then
    skip "Download per-mode GTFS bundles"       "TFNSW_API_KEY not set"
    skip "Compile per-mode timetable (with shapes)" "TFNSW_API_KEY not set"
    skip "Pack binary timetable"                "TFNSW_API_KEY not set"
    skip "Live feeds match the timetable"       "TFNSW_API_KEY not set"
    skip "Local proxy fetches real feeds"       "TFNSW_API_KEY not set"
    skip "Service alerts feed and id match"     "TFNSW_API_KEY not set"
    skip "Live Traffic hazards are read"        "TFNSW_API_KEY not set"
    skip "Park&Ride car parks are read"         "TFNSW_API_KEY not set"
    skip "Local proxy serves real alerts"       "TFNSW_API_KEY not set"
    skip "Engine on the real timetable (bench-real)" "TFNSW_API_KEY not set"
  else
    if [ "${SKIP_DOWNLOAD:-0}" = "1" ]; then
      skip "Download per-mode GTFS bundles"     "SKIP_DOWNLOAD=1"
    else
      step "Download per-mode GTFS bundles"     bash scripts/fetch-gtfs.sh modes
    fi
    # Per-mode bundles, not the Complete bundle: only these carry the trip ids the realtime feeds use.
    compile_modes() {
      local dirs="" d
      for d in $MODE_DIRS; do [ -d "$d" ] && dirs="$dirs $d"; done
      [ -n "$dirs" ] || { echo "no per-mode folders found under data/gtfs"; return 1; }
      # shellcheck disable=SC2086
      npm run compile-gtfs -- --out data/timetable.json $dirs
    }
    step "Compile per-mode timetable (with shapes)" compile_modes
    shapes_check() {
      [ -s data/timetable.shapes.json ] || { echo "no data/timetable.shapes.json"; return 1; }
      ls -l data/timetable.json data/timetable.shapes.json
    }
    step "Route shapes file was written"        shapes_check
    pack_check() {
      npm run pack-timetable -- data/timetable.json data/timetable.bin && ls -l data/timetable.json data/timetable.bin
    }
    step "Pack binary timetable (size is in the log)" pack_check
    step "Live Traffic hazards are read"        npm run check-hazards
    step "Park&Ride car parks are read"         npm run check-carparks
    step "Live feeds match the timetable"       npm run check-live -- data/timetable.bin
    local_proxy_real() {
      local port=8792 pid status
      PORT=$port npx tsx apps/proxy/src/dev-server.ts > "$ROOT/.proxy-real.log" 2>&1 &
      pid=$!
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        curl -sf "http://127.0.0.1:$port/api/delays?modes=metro,rail&trips=probe" > /tmp/proxy-real.json 2>/dev/null && break
        sleep 0.5
      done
      status=0
      grep -q '"feeds"' /tmp/proxy-real.json || status=1
      cat /tmp/proxy-real.json; echo
      kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
      rm -f "$ROOT/.proxy-real.log"
      return $status
    }
    step "Local proxy fetches real feeds (see feed status in log)" local_proxy_real
    step "Service alerts feed decodes; alert ids match the timetable" npm run check-alerts -- data/timetable.bin
    vehicles_check() {
      mkdir -p "$ROOT/vehicle-raw"
      npm run check-vehicles -- data/timetable.bin --save-raw=vehicle-raw
    }
    step "Vehicle feeds: consist, label, carriage fields (check-vehicles)" vehicles_check
    local_proxy_vehicles_real() {
      local port=8796 pid status
      PORT=$port npx tsx apps/proxy/src/dev-server.ts > "$ROOT/.vehicles-real.log" 2>&1 &
      pid=$!
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        curl -sf "http://127.0.0.1:$port/api/vehicles?modes=metro,rail&trips=probe" > /tmp/vehicles-real.json 2>/dev/null && break
        sleep 0.5
      done
      status=0
      grep -q '"feeds"' /tmp/vehicles-real.json || status=1
      head -c 600 /tmp/vehicles-real.json; echo
      kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
      rm -f "$ROOT/.vehicles-real.log"
      return $status
    }
    step "Local proxy serves /api/vehicles from the real feeds" local_proxy_vehicles_real
    local_proxy_alerts_real() {
      local port=8794 pid status
      PORT=$port npx tsx apps/proxy/src/dev-server.ts > "$ROOT/.alerts-real.log" 2>&1 &
      pid=$!
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        curl -sf "http://127.0.0.1:$port/api/alerts" > /tmp/alerts-real.json 2>/dev/null && break
        sleep 0.5
      done
      status=0
      grep -q '"feed":{"ok":true' /tmp/alerts-real.json || status=1
      head -c 600 /tmp/alerts-real.json; echo
      kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
      rm -f "$ROOT/.alerts-real.log"
      return $status
    }
    step "Local proxy serves real alerts (see start of response in log)" local_proxy_alerts_real
    step "Engine on the real timetable (bench-real)" npm run bench-real
    step "Fare check on the real timetable (check-fares, see log)" npm run check-fares
    if [ -s data/walkgraph.bin ]; then
      step "Walking graph vs current walk estimates (check-walkgraph, see log)" npm run check-walkgraph
      step "Feature-boosted walk estimate vs baseline (check-walk-features, see log)" npm run check-walk-features
    else
      skip "Walking graph check" "no data/walkgraph.bin (npm run fetch-osm, then npm run build-walkgraph; see docs/walking-graph.md)"
    fi
  fi

  # -------------------------------------------------------------------------
  # C. Needs your deployed proxy
  # -------------------------------------------------------------------------
  say; say "C. Deployed proxy (needs LIVE_URL)"
  if [ -z "${LIVE_URL:-}" ]; then
    skip "Deployed proxy answers"               "LIVE_URL not set"
    skip "Deployed alerts endpoint answers"     "LIVE_URL not set"
  else
    deployed_check() {
      curl -sS -D - "$LIVE_URL?modes=metro,rail&trips=probe&date=$(date +%Y%m%d)" -o /tmp/deployed.json | head -20
      grep -q '"v":1' /tmp/deployed.json
    }
    step "Deployed proxy answers (JSON, v1)"    deployed_check
    deployed_alerts_check() {
      local url="${LIVE_URL%/delays}/alerts"
      [ "$url" != "$LIVE_URL/alerts" ] || { echo "LIVE_URL must end in /delays"; return 1; }
      curl -sS -D - "$url" -o /tmp/deployed-alerts.json | head -20
      grep -q '"v":1' /tmp/deployed-alerts.json && grep -q '"alerts"' /tmp/deployed-alerts.json
    }
    step "Deployed alerts endpoint answers (JSON, v1)" deployed_alerts_check
  fi
fi

# ---------------------------------------------------------------------------
# Summary and the checks only a human can do
# ---------------------------------------------------------------------------
SUMMARY_FILE="$ROOT/pending-tests-summary.txt"
{
say
say "=============================== SUMMARY ==============================="
say "Run: $(date '+%Y-%m-%d %H:%M:%S %Z')   Flags: quick=$QUICK no-phone=$NOPHONE   key set: $([ -n "${TFNSW_API_KEY:-}" ] && echo yes || echo no)   LIVE_URL set: $([ -n "${LIVE_URL:-}" ] && echo yes || echo no)"
say "Passed: $NPASS   Failed: $NFAIL   Skipped: $NSKIP"
if [ "$NFAIL" -gt 0 ]; then printf 'Failed:%b\n' "$FAILED"; fi
if [ "$NSKIP" -gt 0 ]; then printf 'Skipped:%b\n' "$SKIPPED"; fi
} | tee "$SUMMARY_FILE"
cat <<'MANUAL'

Still needs your eyes (as of v110 the browser items that need no key are automated: npm run e2e; the iPhone screens are covered by the screen tests: see docs/testing.md. What follows is what a person still has to judge) (the script cannot do these):

  Web (npm run web, then open http://127.0.0.1:5173; set VITE_LIVE_URL=<your proxy URL> first for live data)
    [ ] Map still renders after the MapLibre 5.24 bump (tiles, route lines, stop dots, labels).
    [ ] Route lines follow tracks and roads (shapes), not straight stop-to-stop lines.
    [ ] With VITE_LIVE_URL set: a journey card shows a live note (for example "Arriving 3 min late") within a few seconds,
        and a leg shows "(N min late)". Leave it open 30+ s; the map must NOT jump or refit when live data refreshes.
    [ ] With no VITE_LIVE_URL: it says "Scheduled times only (live data not set up)".
    [ ] With the proxy stopped: the page shows "Live data unavailable (...). Showing timetable times." and still works. (Automated: npm run e2e.)
    [ ] Alternatives, no key needed: open http://127.0.0.1:5173/?simulateCancel, plan a journey that uses a vehicle. The
        selected journey must show a red "... is cancelled" note and a "Find alternatives" button. Press it: a list of
        other journeys appears from the origin (or the change stop) at the right time, none using the cancelled trip.
        Click one: the map switches to it. Click it again: the map goes back to the original journey.
    [ ] Alternatives, real data (VITE_LIVE_URL set): when a real delay makes a change "missed" (red), the same button
        appears; alternatives leave after your live arrival at the change stop. Try a few busy morning journeys.
    [ ] Alerts, no key needed: open http://127.0.0.1:5173/?simulateAlert and plan a journey that uses a vehicle. The journey
        card must say "2 service alerts" (amber), and the selected journey must list a "Detour" alert for its first route
        (with a Details drop-down and a "More information" link that opens transport.nsw.gov.au in a new tab) and an
        "Accessibility" alert for its last stop. Pick a different journey: the made-up alerts follow the selected one.
    [ ] Alerts, real data (VITE_LIVE_URL set, so the alerts address is found beside it): plan a few busy journeys in the
        next day. Do alerts appear on journeys that really have trackwork or disruptions? Are any shown that look unrelated
        (a lift alert for a stop you only pass, an alert for another line)? Send me screenshots of wrong ones.
    [ ] Alerts, failure: stop the proxy. The page says "Service alerts unavailable (...). Showing no alerts." and still works. (Automated: npm run e2e.)
    [ ] Alerts, text: an alert body is shown as plain text (no stray HTML tags like <b> or &amp;). If you see any, tell me which alert.
    [ ] Fares: each journey card shows "fare est. $x.xx" and the selected one a line "Estimated Opal fare ...". Change "Fare type":
        the amounts change (child and concession are about half). Plan a Mon to Thu 07:30 trip (peak price) and the same trip
        on a Friday (off-peak, 30 percent less). Compare 10 journeys with what the Opal app or your Opal statement charged, or the
        fare the TfNSW Trip Planner app shows; send me every one that differs, with the stops and time.
    [ ] Fares v28: (a) Metro to train: plan Central to Wahroonga (Metro to Chatswood, then a train). Is the fare the one Opal charges
        for Central to Wahroonga as one trip? (b) Manly Ferry: Circular Quay to Manly, then a bus or train 100 minutes after you
        tapped on: one journey, so the $2 change discount shows; at 135 minutes it does not. A Manly return within 130 minutes should show no
        second charge; confirm on a real trip. (c) Stockton: one crossing is $3.30 peak, $2.31 off-peak (adult). (d) Type this week's spend
        into "Spent this week" near $50: does the estimate stop at the cap like Opal?
    [ ] Airport: plan a trip to or from Domestic or International Airport. The card says "+ airport fee" and the line gives the
        amount. Compare with a real airport trip if you have one (is the fee on top of the fare, as assumed?).
    [ ] Ferry classes: in the npm run check-fares output, the section "Ferry patterns by fare rule" must show the Newcastle to Stockton
        pattern under Stockton, F1 (Circular Quay to Manly) under Manly, and every other Sydney ferry under ordinary. Send me anything misplaced.
    [ ] Re-plan speed: the first "Find alternatives" after loading builds a trip index (about 0.2 s on the synthetic
        network, expect a little more on the real one); later ones should feel instant.
    [ ] Several stops (v65, M8 screen; needs the real timetable, no key):
        (a) Tap "Several stops". Choose a start, then add two stops: Stop 1 with "Stay" 30 and "Arrive by" set, Stop 2 with nothing.
            "Plan trip" shows both stops in that order with arrive, stay and leave times, "Arrive-by ... met", and "Done at ...".
        (b) Tap a stop row: its hop is drawn on the map (green start, red end). Tap it again: the map clears.
        (c) Set Stop 1's "Arrive by" earlier than you could possibly get there: a red sentence names the stop and the time you would arrive.
        (d) Set "Arrive by" before the leave time, or leave a stop's place empty: the form lists the problem and plans nothing.
        (e) Tick "Find the best order" with three stops typed far to near: the order changes and a line says how much sooner it is.
            Untick it: the stops stay in your order. Note how long a 4 stop best-order plan takes (shown under the result), and send me the number.
        (f) Change the date, the leave time or any field: the old result disappears. Switch back to "One destination": single trips still work.
    [ ] Walking pace (v68, M7 slice 2; needs the real timetable and a walk outdoors, no key):
        (a) Open "Your walking pace". The box is unticked and it says "No walks learned yet". Reload the page: still unticked.
        (b) Plan a trip that starts with a walk of 300 m or more, tick "Learn from my walks", tap "Follow this journey" and walk it
            with the phone (Allow location). When you arrive, the panel says "Learned from that walk." and a sentence such as
            "You walk about N% slower than the standard estimate (from 1 walk)". Send me the N and the walk's planned and real minutes.
        (c) Stand at the start for a few minutes before you set off: the learned time must not include the standing.
        (d) Use "Test without travelling" (pretend position and time) with learning ticked: nothing is learned from it.
        (e) With a walk learned, plan the same trip again: the walking times change slightly and no error shows. Reload: the pace is still there.
        (f) "Forget my pace" asks first, then returns to "No walks learned yet" and the next plan is back to the standard walking times.
        (g) Untick the box and follow another journey: no walk is learned.
    [ ] iPhone walking pace (v97, M7; needs the Mac to compile, an iPhone and a walk outdoors, no key):
        (a) Build and run the simulator tests: PaceTests (4) pass.
        (b) Settings, "Walking pace": the switch is off and the sentence says "No walks learned yet". Close and reopen the app: still off.
        (c) Turn it on, plan a trip that starts with a walk of 300 m or more, open "Follow this journey" and walk it with the phone.
            Afterwards Settings says "You walk about N% slower/faster than the standard estimate (from 1 walk)". Send me N and the planned and real minutes.
        (d) With "Pretend position and time" on, nothing is learned. With the switch off, nothing is learned.
        (e) Plan the same trip again: the walking times change a little. Quit and reopen the app: the pace is still there.
        (f) "Forget my pace" asks first, then returns to "No walks learned yet".
    [ ] Saved trips (v99, M15; web needs the real timetable, iPhone needs the Mac, no key):
        (a) Web: plan a trip, select a journey, tap "Save this trip". Open "Saved trips": it is listed with its stops, times and routes. Reload: still there.
        (b) Tap "Plan again, leaving now": From, To and the time fill in, journeys appear and a line says whether your saved route is among them (option N, or "not running").
        (c) "At the saved time today" uses the saved time of day. Rename and Delete (asks first) work. Saving the same journey twice makes two entries with the same default name: tell me if that is confusing.
        (d) iPhone: build and run the simulator tests: SavedTripsTests (4) pass. On the phone, Save this trip from a journey, tap the bookmark button, plan it again, swipe to rename and delete, quit and reopen: the trips are still there.
    [ ] Vehicles and notes (v39; the vehicles address is found beside the delays one, or set VITE_VEHICLES_URL):
        (a) Select a journey: each vehicle leg has a "Vehicles and notes" drop-down. A train shows its class (for example
            "Waratah (A set)"), "Position N s ago" and, if sent, occupancy. A dot appears on the map for each fresh position;
            leave it open 60+ s: the dot moves, the map does NOT refit. Pick another journey: the dots follow it.
        (b) A vehicle older than 10 minutes, or one with no fix time, is NOT drawn and the panel says why. A trip with no vehicle says
            "Vehicle not assigned yet".
        (c) Trains with a consist: a row of numbered carriage boxes, coloured by occupancy only where the feed sent it, with the note
            "Which end is the front is not confirmed". Hover a box for its text. Metro: car names (DTC1, MPC1 ...) in that order.
        (d) CHECK AGAINST A REAL TRAIN: is car 1 at the front or the back in the direction of travel? Tell me, and I will make the layout show a front.
        (e) Notes: add a note on a car, a set (type "T 45" under Set number first), a model, a route and a stop. The journey card says
            "N notes on this journey". Reload the page: the notes are still there. Edit one, delete one, search "My notes".
        (f) Export, delete all, Import the file: every note comes back; importing the same file again adds nothing ("already here").
        (g) With the vehicles proxy stopped: "Vehicle data unavailable ... Showing no vehicle positions." and notes still work.
        (h) Privacy: in the browser's network tab, a vehicles request carries only modes and trip ids (no note text, no places).
        (i) iPhone (v108, needs the Mac and your key; no proxy): build and run the simulator tests: VehicleNotesTests (4) pass. On the phone, open a
            journey with a train or bus leg: a "Vehicles and notes" section lists each vehicle leg. Open one: it shows what the feed sent and where
            each fact came from, and a fresh position puts an arrow on the map that moves within about 30 s. "Vehicle not assigned yet" for a trip with
            no vehicle. Type a set number for a train (for example T 45) and press return: "Set T 45 (typed by you)" shows and the note targets include it.
            Add a note on a car, the set, the route and a stop; swipe a note to edit or delete; quit and reopen: the notes are still there.
            Settings, "Vehicle notes": Export notes opens the share sheet with one file; delete all notes, Import that file: they come back,
            and importing it again adds nothing. With no key saved: notes still work and the section says live vehicles need the key.
            Tell me which end of a train is the front if you can see it (same question as (d)).
        (j) Buses, ferries and light rail (v129; web needs your key and the proxy, iPhone needs the Mac and your key): open a journey with a bus leg.
            The vehicle reads like \"Scania L94\" (no \"~\" in it), with the body maker on its own line, \"Fleet number NNNN (feed)\", \"Room for 1
            wheelchair (from the feed)\" and \"Air conditioned\" where the feed sent them. Say if the fleet number matches the number painted on the
            bus. A ferry shows \"Vessel <name> (feed)\" and its class. Add a note on a bus (the target reads \"Vehicle <fleet number>\"), then plan
            a later trip on the same bus: the note is found again. A bus with no fleet number offers no vehicle note. Light rail: CBD shows its
            car numbers as the set; Inner West shows its model only. Tell me what you see for a bus with 0 or 2 wheelchair spaces if you come across one.
    [ ] Data browser on the iPhone (v133, M1; Settings, "Timetable data"; needs the Mac build; no key):
        (a) Stops: type "Central" and a station appears; open it: today's departures from now, a Day picker, the routes that stop there and, for a big station, its other platforms. Times should match the Transport NSW app for the same stop.
        (b) Tap "Stops near me" and allow location: stops within a few hundred metres are listed with their distances. Refuse it: a plain message, no error.
        (c) Routes: type "T1" or a bus number; open a route, change the Day, open a pattern, then a run: every stop with its time. Open a stop from the run.
        (d) Overview: counts by mode and feed, and the dates the timetable covers. Light and dark mode and the biggest text size read well.
        (e) Live (v134; needs your key saved in Settings): open a busy station's stop page: departures show "N min late", "on time" or "Cancelled" in colour, matching the Transport NSW app. Without a key none of this appears and nothing is said.
        (g) Alerts tab (v135; needs your key): the list matches the Transport NSW alerts page; the search box and the Effect picker narrow it; open one out: its dates (Sydney time), link and the routes and stops it names, each of which opens.
        (h) Route page, looking at today: "On the road now (scheduled)" lists runs that are running at this minute; with a key their delays show. Maps: the stop page shows the stop and its platforms, a pattern or run page (v136) shows its stops and a line along the real track or road, not straight between stops, if data/timetable.shapes.json was there when prep.sh ran. Note any line that goes somewhere wrong, and whether the first such map is slow to appear. Tell me if a map opens on the wrong place.
        (f) A stop or route with a service alert (compare with the Transport NSW alerts page) shows it under "Service alerts" with its link; alerts are fetched again only after 5 minutes. Turn on airplane mode and open a stop: the timetable stays and a line says live information could not be fetched.
    [ ] iPhone journey and Follow maps (v137; needs data/timetable.shapes.json when prep.sh runs): plan a train and a bus trip: each ride follows the real track or road
        from where you board to where you get off, also in Follow. Note any line that doubles back or runs past a stop, and whether the first map is slow.
    [ ] Footpaths on the web map (v132, P1; needs the real timetable and public/walkgraph.bin, or an internet connection for the public foot router):
        (a) Plan a trip that starts or ends with a walk of a few hundred metres: the dashed grey walk follows streets and paths, not a straight line.
        (b) Pick a journey that changes between two platforms of one big station (Central, Town Hall): the change is not drawn as a street walk.
        (c) With walkgraph.bin present, the network tab shows no request to routing.openstreetmap.de. Tell me about any walk drawn as a long detour.
    [ ] Several people and address search on the web (v130 M16, v131 M17; needs the real timetable; no key):
        (a) Plan a trip. Tick "Several people travelling": the Fare type and Spent boxes go, and the form shows 2 adults. Each journey says "fare est. $X for 2".
            Change the steppers (for example 1 adult, 1 child, 1 senior): the total changes; the selected journey lists each type "at $Y each".
        (b) Type "two adults, one youth and a baby" and press Use this: 2 adults, 1 child or youth, and "Not priced: baby". Type "two adults and a dragon": "Not understood: dragon. Nothing was changed."
        (c) Untick it: the single Fare type comes back. Tell me if the total looks wrong against the Opal fare for one person times the head count.
        (d) In a From field type "Hyde Park" and press Enter (or the Search addresses line): addresses and places appear under the stops, marked "Address or place". Nothing is sent before you do that; in the network tab, one request to nominatim.openstreetmap.org per search.
        (e) Pick an address as From and a station as To: a journey starts with a walk. Search for a place outside Sydney (for example "Canberra Parliament House"): the note says it is outside the timetable area.
        (f) A search that only repeats a station you can already pick says so instead of listing it twice.
    [ ] Data browser (v41; open /data.html, or the "Browse the timetable data" link under the planner heading; delays need VITE_LIVE_URL):
        (a) Overview shows counts by mode and feed and the date range the timetable covers; search for a station and a route number.
        (b) Stop page: departures for today match the Transport NSW app for the same stop and time; delays and alerts appear when the proxy is on.
        (c) "Near me" lists nearby stops after you allow location; refusing it shows a plain message, not an error.
        (d) Route page: pick a pattern, change the date, see runs; "on the road now" lists live trips. Open a trip: stop times, calendar and delays.
        (e) Back and forward buttons and a copied address (for example #/stop/...) return to the same view; light and dark mode both read well.
    [ ] Dev-server proxy and vehicle browsing (v42; run TFNSW_API_KEY=... npm run web, no second terminal):
        (a) The terminal prints "live proxy: on at /api/delays, /api/alerts and /api/vehicles". The planner shows live notes and /data.html says Live vehicles: on.
        (b) In the browser's page source and network tab the key text appears nowhere (only /api/... addresses on 127.0.0.1).
        (c) Vehicles tab: trains, Metro, light rail and ferries list with positions; search "waratah" and a route such as T1; the Bus button loads buses (note how long it takes and how many rows).
        (d) Open a vehicle: fleet class, set, how full, map and car list look right; compare one train with what you see on the platform or in the Trip Planner app.
        (e) Open a trip from a route page: "Vehicle now" names the vehicle (or says none is reporting) and links to its page.
        (f2) Open a vehicle, expand Raw JSON: both blocks fill in; the list page JSON links open in a new tab.
        (g) Route colours: T1 to T9, M1, a ferry (F1) and a light rail line (L1) show the chart colours with readable text; an intercity line (Blue Mountains, South Coast, Hunter) and a regional train show theirs. Send me the short names any intercity or regional route shows if its colour is wrong.
        (f) Send me: how many vehicles show per mode, how many are "not in the timetable", and anything that looks wrong.
    [ ] Walking paths on the device (v44; needs data/walkgraph.bin from npm run fetch-osm then npm run build-walkgraph, restart npm run web after building it):
        (a) Under the planner the note says "Walking paths are routed on this device from OpenStreetMap data". Without the file it says they come from routing.openstreetmap.de.
        (b) Plan a few journeys inside the graph's area: walking legs (dotted) follow streets and paths, not straight lines. Walks the graph cannot route stay straight.
        (c) Network tab: with the file loaded, no request goes to routing.openstreetmap.de; /walkgraph.bin is fetched once per page load.
        (d) Send me screenshots of any walk that takes an odd way round (for example across rail lines at Redfern or to a harbour wharf) and how long the first map draw took.
    [ ] Follow this journey (v48; web only; the browser only gives a position on https or on localhost, so use npm run web on the same computer, or the deployed https site on the phone):
        (a) Plan a journey, press "Follow this journey". The browser asks for location; allow it. With a journey that is not running now it says so and offers the test controls.
        (b) Open "Test without travelling". Pretend you are at the first stop with the time 10 minutes before the first train: it says to board that train at its time. Move the pretend time past the departure by 2 minutes: it says the vehicle has left and offers "Plan another way".
        (c) Pretend you are at a middle stop of a train leg at a time during that leg: it names the stop and how many remain. Pretend you are at the last stop: "Get off here".
        (d) Press "Plan another way" and choose an option: the journey list now shows only that option and the panel keeps following it.
        (e) Real trip: follow a real journey and send me what it said at each stage, anything that jumped around, and the battery use over the trip. Check the screen stayed on.
    [ ] Nightly timetable and download (v45; needs the repo secret TFNSW_API_KEY and the code pushed to GitHub):
        (v124) Regional scope: the build now downloads nswtrains and regionbuses. Note the stop and trip counts and the size of
        timetable.bin (the limit is 80 MB), plan Central to Dubbo, and see that it says the fare is not estimated.
        (a) Actions tab > "Nightly timetable" > Run workflow. It should finish green and the release "timetable-latest" should list timetable.bin, timetable.shapes.json and BUILT.txt.
        (b) On your machine: npm run fetch-timetable (add TIMETABLE_REPO=owner/name if the git remote is not set; add GITHUB_TOKEN=... if the repository is private). It should print "Done" with the file sizes.
        (c) Move or rename data/timetable.json, then npm run web: the planner still loads (it uses the binary file) and a journey plans.
        (d) Send me the workflow's run time, the file sizes, and any red step with its log lines.


  M18 step N2, Dynamic Island and lock screen (v120; on the iPhone 14 Pro):
    [ ] Follow a journey, then go to the home screen: the Dynamic Island shows the stage symbol and minutes left. Hold it: instruction, progress bar, arrival time.
    [ ] Lock the phone: the card shows the instruction and arrival time, and changes as you move (or in Practice). Press End: it disappears.

  v121, journey options and walking paths (on the iPhone 14 Pro):
    [ ] Plan a trip that has later departures: up to 5 options are listed, each leaving later or arriving earlier than the others, none worse in every way.
    [ ] Open a journey with a walk: the map draws the footpath, not a straight line. Follow it: the banner gives turn-by-turn while walking, and Find a way back appears if you leave the path.
MANUAL
if [ "$NOPHONE" = "1" ]; then
  say "  iPhone 11: SKIPPED (--no-phone). Run again without the flag when you have your phone: the list is 'iPhone 11' in this file."
else
  cat <<'PHONE'
  iPhone 11, SwiftUI app (v64, multi-stop screen v66; run bash apps/ios/scripts/prep.sh, open apps/ios/TransitPlanner.xcodeproj, pick your
  team under Signing & Capabilities, plug in the phone, press Run; a free personal team works for 7 days at a time)
    [ ] The app opens and loads. Send me the Timings line (start, load, engine) after a cold start. This decides Q31 and the port.
    [ ] Plan Central Station to Parramatta Station at about 9 am on a weekday, three times. Send me the three "Search ... ms" lines.
    [ ] Typing in From or To lists places within a moment; the screen never freezes while planning.
    [ ] Memory: in Xcode's Debug navigator, the app's memory after loading (one number). Send it.
    [ ] Open a journey: walk and transit steps read sensibly and times match the list.
    [ ] Walking ducking (v96): play music, start a test walk near a crossing, drag the slider through it. The music should lower while the prompt is open and come back after. The Position error stepper at 70 m should show a weak-position note.
    [ ] Several stops (v95): the parity test MultiStopParityTests runs with the simulator tests above; note any failure text.
    [ ] Walking directions (v93, v94 adds next walk and sideways test; needs data/walkgraph.bin before prep.sh): a journey with a long walk lists "Walking directions"; open it, drag the test slider along, and check the headline, metres left and the spoken words make sense. Without the file, the link must not appear.
    [ ] Several stops (v66, never compiled before: expect small compile fixes first; the 17 MultiStopFormTests should pass in the simulator):
        (a) Tap "Several stops". Choose From, add two stops: Stop 1 with "Arrive by" on and "Stay" 30, Stop 2 plain. "Plan trip" lists both
            in order with arrive, stay and leave times and "Arrive-by ... met".
        (b) Tap a stop row: the journey screen opens for that hop. Go back: the result is still there.
        (c) Change a stop, From, or the Leave time: the old result disappears. Switch to "One destination": single trips still work.
        (d) Tap Up, Down and Remove on a stop: only that button acts (not every button in the row).
        (e) Tick "Find the best order" with 4 stops typed far to near: the order changes and a line says how much sooner. Send me the
            "Several stops: ... ms" line in Timings. This decides the best-order limit on the iPhone 11 (Q31).
  iPhone 11, SwiftUI journey screen (v69, map and journey card; never compiled: expect small compile fixes first; the 5 JourneyMapTests should pass in the simulator):
    [ ] Plan any trip with a train and a walk, then open a journey: a map shows at the top, zoomed to fit the whole trip.
    [ ] The train is drawn in its line colour (T4 blue, T1 yellow, M1 teal, F1 green) and the walks as grey dashes. Green dot at the start, red at the end, white dots at changes.
    [ ] The steps below show a coloured chip for each service, board and get-off times and stop counts. The journey list shows the same chips.
    [ ] Send me a screenshot of the journey screen and of the journey list, and say what still looks wrong.
  iPhone 11, SwiftUI fares (v70; never compiled, and the engine script must be rebuilt: prep.sh does that; the 5 FareTests should pass in the simulator):
    [ ] Plan Central Station to Parramatta Station on a weekday: each journey in the list has a line "Fare est. $x.xx". Open one: the same estimate shows under the summary with "Based on the ... price list".
    [ ] Compare three of those with the TfNSW Trip Planner or an Opal statement and send me any that differ by more than 10 cents.
    [ ] Change "Fare type" to Child or youth and plan again: the fares are lower. Quit and reopen the app: the choice is remembered.
    [ ] A trip that is only a walk shows no fare line. A trip to the airport shows "+ airport fee".
  iPhone 11, SwiftUI live delays (v71; never compiled, the engine script must be rebuilt (prep.sh does it); the 5 LiveTests should pass in the simulator; needs your TfNSW key):
    [ ] Tap the gear (top right), paste your TfNSW key, Save key. It says a key is saved. Quit and reopen the app: it still says so.
    [ ] Plan a trip that starts within the next hour (a train or bus). Under the list it says "Live times from Transport for NSW, updated hh:mm:ss"; at least one journey shows a note such as "Arriving 3 min late" or "Arriving on time".
    [ ] Open that journey: each train or bus step shows a note ("4 min late" or "on time") and live times; compare one with the TfNSW Trip Planner or the station board and tell me if they differ.
    [ ] Wait two minutes with the list open: the "updated" time moves on. Send me the Timings line and how long the first live refresh took (a stopwatch is fine; buses is the biggest feed).
    [ ] Remove the key in Settings: the list says times are from the timetable and the notes disappear. Paste a wrong key: it says Transport for NSW did not accept the key, and journeys still show.
    [ ] Turn on aeroplane mode, plan again: journeys still show, with a short reason under the list.
  iPhone 11, SwiftUI service alerts (v72; never compiled, rebuild the engine script with prep.sh; LiveTests now has 7 tests, all should pass; needs your TfNSW key):
    [ ] Plan a trip on a line with a current alert (trackwork or a lift out of order; see the alerts list at transportnsw.info). The journey in the list shows an orange or red line such as "1 service alert".
    [ ] Open it: a "Service alerts" section above the steps shows the kind (for example "No service"), the headline, "More" opens the longer text, and "Details on the web" opens TfNSW's page if there is one. The step it touches says "1 service alert, see above".
    [ ] Compare with transportnsw.info: tell me any alert it shows for that trip that the app does not, or one the app shows that does not belong.
    [ ] Plan again within 5 minutes: alerts still show (they are not downloaded again). Send me the Timings line and how long the first refresh took with alerts (the alerts feed is one more download).
    [ ] Remove the key in Settings: the alert lines disappear with the live times.
  iPhone 11, SwiftUI follow this journey (v73; never compiled, rebuild the engine script with prep.sh; the 4 FollowTests should pass):
    [ ] Open a journey, tap "Follow this journey". iOS asks for your position with the Q33 wording; allow it "While using the app".
    [ ] Plan a trip leaving within the hour and follow it for real: the sentence changes from walking to waiting to on board, and the arrival time moves with live delays. Tell me any sentence that was wrong for where you were.
    [ ] If the screen says it could not work out the Sydney clock, tell me: JavaScriptCore then lacks Intl time zones and the clock must come from Swift.
    [ ] At a desk, turn on "Pretend position and time": pick each place and set the time just before and after each departure. Check "Connection is tight", and that a missed vehicle shows "Plan another way from ...".
    [ ] Tap "Plan another way": a list of new journeys appears; pick one and it follows that one. Going back shows the same new list.
    [ ] Plan a trip for tomorrow and follow it: it says the journey is not happening now.
    [ ] The screen stays on while following and goes back to normal after you leave the screen.
  iPhone 11, SwiftUI visual pass (v74; never compiled; the 9 JourneyInsightsTests should pass):
    [ ] Planner: From and To sit in one block with a green and a red dot; typing shows suggestions with mode symbols; the x clears a field; the arrows swap the two places (the text moves with them, also when one field is empty).
    [ ] "Now" sets the leave time to the current time. "Plan journey" is full width, shows "Planning…" while it works and is greyed until both places are picked.
    [ ] Before the first plan the "Where to?" hint shows; after a plan it goes. Several stops: the start field and leave time still clear an old result when changed.
    [ ] Each journey is its own card: times and duration large, line chips, fare, the bar (walks faint, trains in line colour, waits dashed). Do the bar widths look right against the times? Do the labels (Fastest, Cheapest, Fewest changes, Least walking) look right, and do they stay off when journeys are equal?
    [ ] Dark mode and the largest text size: nothing unreadable or cut off (not checked anywhere yet).
    [ ] Follow screen: the icon and colour change with the stage (orange when tight, missed or off route; green on arrival).
    [ ] Tell me what still looks bare. A leg timeline, an app icon, a launch screen and haptics were left out on purpose.
  Crossings in the walking graph (v76; needs the OSM tiles: npm run fetch-osm, then npm run build-walkgraph):
    [ ] build-walkgraph prints a "Mapped crossings" line. Send me it: if signals and zebra counts look far too low for Sydney, the tag reading needs work.
    [ ] The new walkgraph.bin starts with WGR2 and the web app still loads it (walking paths on the map as before). An old WGR1 file still loads.
  Junction sides (v77; needs data/walkgraph.bin): no new file needed.
    [ ] Take a walk you know with the planner and print its junctions (a script for this is not written yet; tell me if you want one). Do the left and right side streets match what is there? With a v77 file, footpaths and lanes are counted as streets; the v78 file below fixes that.
  Road class and bridges or tunnels in the walking graph (v78; needs the OSM tiles you already have in data/osm: only npm run build-walkgraph again, no new download):
    [ ] build-walkgraph prints "Edges by road class" and "Grade-separated edges" lines. Send me them. Sydney should show many path and local edges, some collector, arterial and main, and bridges in the thousands. If almost everything is "unknown" or there are no bridges at all, the tag reading needs work.
    [ ] The new walkgraph.bin starts with WGR3 (v78), WGR4 (v80), WGR5 (v81) or WGR6 (v82 or later; head -c 4 data/walkgraph.bin) and the web app still loads it (walking paths on the map as before). An old WGR1 or WGR2 file still loads.
    [ ] Same walk as the v77 junction check: the side streets should now be real streets only (a sidewalk or a laneway is not counted). Tell me if a laneway you would call a street is missed (service ways are left out by default).
  Street names in the walking graph (v80; same rebuild, npm run build-walkgraph again, no new download):
    [ ] build-walkgraph prints a "Street names" line (distinct names and the share of edges with one). Send me it. Sydney should have tens of thousands of names; if the share is very low (under about a third of edges) most turns will get no name, because sidewalks are often unnamed.
    [ ] Send me the size of data/walkgraph.bin before and after (ls -l). It was not measured; the name table is the only addition.
    [ ] The web app still loads the file (JavaScriptCore on the phone has no TextDecoder, so the file's names are read by hand; the golden tests do not cover a file with names, so check one name on the phone when the Swift side uses it).
  Sidewalks named after the road beside them (v81; same rebuild, npm run build-walkgraph again, no new download):
    [ ] build-walkgraph prints a "Footpath edges named from the road beside them" line. Send me it with the "Street names" line. In the CBD, where sidewalks are mapped, most sidewalk edges should get a name; a share near 0 means the search is too strict, and a high share in parks means it is too loose.
    [ ] The new walkgraph.bin starts with WGR5 (head -c 4 data/walkgraph.bin) and the web app still loads it. Send me its size (ls -l); v81 adds two more per-edge arrays (about 3 bytes per edge).
    [ ] Take a CBD walk you know along a sidewalk with a turn into a quiet street (not George or Pitt, which are too big to be named) and print walk(...).streets (npm run walk-guidance -- --from LAT,LON --to LAT,LON, v84). Is each sidewalk stretch named after the street it runs beside? Any wrong names (a path in a park named after a nearby street, or the street on the other side of a building)?
  Station entrances as landmarks (v82; same rebuild, npm run build-walkgraph again, no new download):
    [ ] build-walkgraph prints a "Landmarks on walkable ways" line. Send me it. Sydney has a few hundred station entrances; a number far lower means most are mapped as lone nodes, which the current download does not fetch (question Q34).
    [ ] The new walkgraph.bin starts with WGR6 (head -c 4 data/walkgraph.bin) and the web app still loads it.
    [ ] Tell me three entrance names as the planner would say them (npm run walk-guidance -- --from LAT,LON --to LAT,LON, v84). If they read badly ("the Central Station Platform 1 station entrance"), the wording rules need changing.
  Parks, public buildings and lone entrances as landmarks (v83; bash scripts/fetch-landmarks.sh first, 10 to 40 minutes, then npm run build-walkgraph):
    [ ] fetch-landmarks.sh finishes with 0 failed (re-run to retry). Try BBOX="-33.95 151.15 -33.80 151.30" first if you want a quick test. Send me the size of data/osm-landmarks (du -sh).
    [ ] build-walkgraph prints a "Landmarks from N landmark tiles" line. Send me it. The walkgraph.bin starts with WGR7 and the web app still loads it; send me its size.
    [ ] Take a walk you know past a named park or town hall and print walk(...).landmarks (npm run walk-guidance -- --from LAT,LON --to LAT,LON, v84). Is it found, at about the right place, and is 25 m too noisy inside parks?
  Rail crossings (v85; same rebuild, npm run build-walkgraph again):
    [ ] build-walkgraph prints "Mapped crossings" with a rail count. Send me it. Sydney has many level crossings and tram crossings; a count of 0 means the railway nodes are not on footpaths in the tiles, and I will look at the tags again.
    [ ] Take a walk you know across a level crossing or a tram crossing (npm run walk-guidance -- --from LAT,LON --to LAT,LON) and check "Mapped crossings" lists it as rail.
  Busway crossings and roads with no footpath (v87; bash scripts/fetch-busways.sh first, one request, then npm run build-walkgraph):
    [ ] fetch-busways.sh finishes with "Done". Send me the size of data/osm-busways/busways.json.
    [ ] build-walkgraph prints a "Mapped crossings" line with a busway count. Send me it. A count of 0 is possible if footpaths and busways never share a node in the data; tell me and I will look at how the T-way crossings are mapped.
    [ ] Take a walk you know across a busway or bus lane crossing, and one along a road with no footpath (npm run walk-guidance -- --from LAT,LON --to LAT,LON). Does "Mapped crossings" show busway, and "On a road with no footpath" show the stretch?
  Walking directions screen (v88; needs the web app with a walkgraph.bin loaded, npm run dev, and a journey with a walk of 60 m or more):
    [ ] Under "Follow this journey" there is a "Walking directions" button. It starts, shows the next turn, the metres to it, metres left and a bar.
    [ ] Open "Test without walking" and drag the slider. Do the turn texts, "Get ready" and "now" cues and any crossing warning come in a sensible order? Tick "Speak directions" and drag slowly: is it said once each?
    [ ] In "Test without walking", set 90 m to the left and press "Send this position again", then "Send it again 10 s later". The status should become "Away from the walk" and "Find a way back" should appear; pressing it should give a sensible new walk to the same destination. Then set accuracy to Weak (90 m): it should say "Weak position", say nothing about turns, and never offer a way back.
    [ ] On a journey with two walks (a walk, a ride, a walk), drag the slider to the end of the first. Does "Next walk: ..." appear with the right places and distance, and does it start the second walk from its own start when pressed?
    [ ] Take a real short walk with it (the phone needs location allowed). Does it say "Weak position" indoors, and does it stay quiet about turns then? Tell me anything confusing.
  Slip lanes and shared paths (v86; same rebuild, npm run build-walkgraph again):
    [ ] Take a walk you know past a slip lane (a left-turn lane at a big intersection) and one along a shared path (npm run walk-guidance -- --from LAT,LON --to LAT,LON). Does "Mapped crossings" or "Unmarked road crossings" show [slip lane], and "Shared with cyclists" the shared stretch?
    [ ] Count how many shared stretches a typical 1 km CBD walk shows. If nearly every footpath counts as shared (Sydney tags many footpaths bicycle=yes), tell me and I will tighten the rule (for example only designated).
  Implicit crossings (v79; needs the v78 walkgraph.bin above):
    [ ] Take a walk you know that crosses a few streets, including one with no zebra or lights, and print walk(...).implicitCrossings (npm run walk-guidance -- --from LAT,LON --to LAT,LON, v84). Is the unmarked street found, and are mapped crossings left out of it? Are there prompts for places that are not crossings (a path that only touches a road)? Residential streets and up count by default.
  iPhone 11, old React Native app, reference only (EXPO_PUBLIC_LIVE_URL=<your proxy URL> npm run mobile, scan the QR code in Expo Go)
    [ ] App loads. Send me the three footer timings (read, decode, index) and one search time. These decide memory work.
    [ ] Search does not freeze for long (over about 300 ms means move planning off the JS thread).
    [ ] Date and time picker works. Apple Maps shows route lines, dots and labels.
    [ ] Live note appears on result cards and in the journey sheet; tight or missed connections show in amber or red.
PHONE
fi
cat <<'MANUAL'

  Boat, driving and cycling (v193 to v196)
    [ ] Boat: rebuild the water file, then plan Manly to Parramatta. Does the line stay on the correct side of the marks?
    [ ] Drive: enter fuel use, save the FuelCheck key in Settings, get prices near a start and tap one.
    [ ] Cycle: plan a short ride, tap Start ride, and check the spoken turns, the push warning and a new route after a wrong turn. Do this somewhere safe, on foot first.

  Data
    [ ] check-live (v35): regional feeds (nswtrains, regionbuses) are not judged. Under 80 percent on another feed is a warning, under 50 a failure.
        Known from the 7 Dec run: Sydney Trains 75, CBD light rail 62 (warnings). Send me the log if any feed fails.
    [ ] check-alerts: the feed decoded, and at least half of the route ids that alerts name are in the timetable. Send me the
        "effects" and "selectors" lines, and any route ids it lists as missing. Also check the alerts response is protobuf: if
        the step fails with a decode error, TfNSW may be sending JSON for /v2/gtfs/alerts/all (see docs/service-alerts.md).
    [ ] check-alerts, parent stations (v34): it prints "timetable stops with a parent station: N of M" (N should be several hundred,
        not 0; if 0, recompile: SKIP_DOWNLOAD=1 bash scripts/pending-tests.sh --no-phone) and the stop-id match rate, which was 1 of 105
        before v34 and 40 of 105 after (v35 lists the missing ids: send me those). Then plan a trip from or to a station with a current lift or station alert
        (see the alerts list at transportnsw.info): the journey card should show it as an "Accessibility" or station alert.
    [ ] Late-night: set the time to 00:30 to 02:30 on a Saturday or Sunday and plan a trip that a night bus or train would
        serve. It should find one (before v26 it found none until the morning). Compare a couple against the TfNSW Trip Planner.
    [ ] npm run check-fares (needs data/timetable.json): (a) the rail route names must be sorted sensibly into Sydney (T1, T2, M1...)
        and intercity (BMT, CCN, SCO, SHL...); (b) it says how many rail and metro stops matched the Opal distance table by name,
        and lists the ones that did not. Send me the whole output. It also prints sample fares to compare against Opal.
    [ ] bench-real prints "Runs crossing midnight kept" and a night-query line. Send me both; the first is the extra memory
        cost, the second says how many night searches now find a journey.

    [ ] check-vehicles (spec: docs/vehicle-features.md sections 2.2 and 8): send me the whole section for sydneytrains, metro and nswtrains,
        and the vehicle-raw folder if you can (the raw feed bytes, no key in them). I need: does "consist" appear, how many cars, what the
        carriage inner fields hold (is one an all-digit car number?), how often "label" is empty, and what track direction vs bearing shows.
        Separately, once, on a platform: note a train's set number, which end is the front, and the car numbers you can see, so I can
        check which end position 1 is (spec 4.2).

Send me the results zip named below (it contains no key) and any of the unchecked boxes that went wrong.
MANUAL

# ---------------------------------------------------------------------------
# Bundle the results into one zip to send
# ---------------------------------------------------------------------------
make_results_zip() {
  command -v zip >/dev/null 2>&1 || { say "No results zip: the zip command is not installed (send pending-tests.log instead)."; return 1; }
  local stamp out stage f
  stamp="$(date +%Y%m%d-%H%M%S)"
  out="$ROOT/pending-tests-results-$stamp.zip"
  stage="$(mktemp -d)"
  mkdir -p "$stage/results"
  for f in pending-tests.log pending-tests-summary.txt vehicles-proxy.json alerts-proxy.json vehicles-report.txt; do
    [ -f "$ROOT/$f" ] && cp "$ROOT/$f" "$stage/results/"
  done
  [ -d "$ROOT/vehicle-raw" ] && cp -R "$ROOT/vehicle-raw" "$stage/results/vehicle-raw"
  [ -d "$ROOT/data/tp-debug" ] && cp -R "$ROOT/data/tp-debug" "$stage/results/tp-debug"
  # Sizes and versions of the data files (not the files themselves, which are large).
  {
    echo "Project: $(sed -n 's/^Last updated:.*(\(v[0-9][0-9.]*\)).*/\1/p' "$ROOT/STATUS.md" 2>/dev/null | head -n 1)"
    echo "Node: $(node --version 2>/dev/null)   npm: $(npm --version 2>/dev/null)   OS: $(uname -srm)"
    echo; echo "Data files:"
    ls -l "$ROOT"/data/timetable.json "$ROOT"/data/timetable.shapes.json "$ROOT"/data/timetable.bin 2>/dev/null
  } > "$stage/results/environment.txt"
  # The key must not be in anything we send. The key itself is never printed.
  if [ "${#TFNSW_API_KEY}" -ge 8 ] && grep -rIlF -- "$TFNSW_API_KEY" "$stage/results" >/dev/null 2>&1; then
    say "STOPPED: your TFNSW_API_KEY text is in these result files, so no zip was made (the key is not shown):"
    grep -rIlF -- "$TFNSW_API_KEY" "$stage/results" | sed "s#^$stage/results/#  #"
    rm -rf "$stage"
    return 1
  fi
  ( cd "$stage" && zip -r -q -X "$out" results ) || { rm -rf "$stage"; say "Could not create the results zip."; return 1; }
  rm -rf "$stage"
  say
  say "Results zip (send this): $out"
  say "  $(unzip -Z1 "$out" | grep -vc '/$') files, $(du -h "$out" | cut -f1)"
}
make_results_zip || true

[ "$NFAIL" -eq 0 ]
