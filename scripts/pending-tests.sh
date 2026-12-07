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

Still needs your eyes (the script cannot do these):

  Web (npm run web, then open http://127.0.0.1:5173; set VITE_LIVE_URL=<your proxy URL> first for live data)
    [ ] Map still renders after the MapLibre 5.24 bump (tiles, route lines, stop dots, labels).
    [ ] Route lines follow tracks and roads (shapes), not straight stop-to-stop lines.
    [ ] With VITE_LIVE_URL set: a journey card shows a live note (for example "Arriving 3 min late") within a few seconds,
        and a leg shows "(N min late)". Leave it open 30+ s; the map must NOT jump or refit when live data refreshes.
    [ ] With no VITE_LIVE_URL: it says "Scheduled times only (live data not set up)".
    [ ] With the proxy stopped: the page shows "Live data unavailable ... Showing timetable times." and still works.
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
    [ ] Alerts, failure: stop the proxy. The page says "Service alerts unavailable ... Showing no alerts." and still works.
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
    [ ] Nightly timetable and download (v45; needs the repo secret TFNSW_API_KEY and the code pushed to GitHub):
        (a) Actions tab > "Nightly timetable" > Run workflow. It should finish green and the release "timetable-latest" should list timetable.bin, timetable.shapes.json and BUILT.txt.
        (b) On your machine: npm run fetch-timetable (add TIMETABLE_REPO=owner/name if the git remote is not set; add GITHUB_TOKEN=... if the repository is private). It should print "Done" with the file sizes.
        (c) Move or rename data/timetable.json, then npm run web: the planner still loads (it uses the binary file) and a journey plans.
        (d) Send me the workflow's run time, the file sizes, and any red step with its log lines.

MANUAL
if [ "$NOPHONE" = "1" ]; then
  say "  iPhone 11: SKIPPED (--no-phone). Run again without the flag when you have your phone: the list is 'iPhone 11' in this file."
else
  cat <<'PHONE'
  iPhone 11 (EXPO_PUBLIC_LIVE_URL=<your proxy URL> npm run mobile, scan the QR code in Expo Go)
    [ ] App loads. Send me the three footer timings (read, decode, index) and one search time. These decide memory work.
    [ ] Search does not freeze for long (over about 300 ms means move planning off the JS thread).
    [ ] Date and time picker works. Apple Maps shows route lines, dots and labels.
    [ ] Live note appears on result cards and in the journey sheet; tight or missed connections show in amber or red.
PHONE
fi
cat <<'MANUAL'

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
