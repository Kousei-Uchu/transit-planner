# Trip sharing (spec, M5b)

Added 7 December 2026 (v33) at the owner's request; link style and domain decisions added in v34. **Specification only: no code yet.** Evidence is marked as in
`docs/tfnsw-data-sources.md`: Confirmed (read or run), Secondary, Unverified. How Messages previews, universal links and background
location behave on iOS is written from memory and **Unverified**: nothing here has been tried on a real phone.

## 1. What the owner asked for

A way to send someone else your **current position, your ETA and your delays**, so they can follow your trip. It can arrive three ways:

1. In **Messages** (an embedded, "rich" message rather than a bare link).
2. On the **web** (open a link in any browser).
3. In the **app on their phone**.

## 2. The key decision: two levels

Most of what a recipient wants (when will they arrive, are they late, which train are they on) can be worked out **without the
sharer's phone sending anything**. The planned journey plus the live feeds we already have are enough. Only "where exactly is the
person" needs their location and a place to store it. So sharing is split in two:

| | Level 1: journey link | Level 2: live location |
|---|---|---|
| Recipient sees | planned journey, live ETA, delay in minutes, change problems, alerts, where the **vehicle** is | all of Level 1, plus the **sharer's own position**, and "arrived" |
| Sharer's location used | No | Yes, explicit opt-in each time |
| Needs somewhere to store data | **No.** The journey is in the link; live data comes from the existing proxy | **Yes**, a small short-lived store |
| New server pieces | one stateless function for the link preview | a store plus about three functions |
| Fits the "no hosted backend" plan | Yes | Only with the store decision in 9.3 |

[Recommendation] Build Level 1 first. It answers the ETA and delay half of the request completely, and the vehicle position covers most
of "where are they" for someone on a train or bus. Level 2 is a separate step after the store is chosen.

## 3. Features and how they behave

### 3.1 Sharing (web app first)

- A **Share trip** button on the selected journey. On phones it opens the system share sheet (`navigator.share`, Unverified on
  every browser); elsewhere it copies the link.
- Options in the dialog: **link style** (a switch between "Show a preview in Messages" and "Private link", see 4.2), **name shown** (free text, blank by default, shown as "Someone's trip" when blank), **hide exact start and end**
  (replaces the first and last place names with "start" and "destination"), and, once Level 2 exists, **Share my live location**
  (off by default).
- The message text always includes the facts, so it works in any messenger even if the link never opens, for example:
  "Sam is travelling Central to Wahroonga, planned arrival 17:42. Follow: https://...". The text says **planned**, because a message
  never updates.

### 3.2 What the recipient's page shows

One state at a time, chosen from the snapshot, the clock and the live data:

| State | Shown when | Wording rule |
|---|---|---|
| Not started | before the first departure | "Leaves 17:05 from Central" |
| On the way | between first departure and last arrival | current leg, next change, ETA |
| Late or early | live ETA differs from plan | "Arriving about 3 min late (17:45, planned 17:42)" |
| Change at risk | a change is tight or missed (existing `ConnectionCheck`) | "May miss the connection at Chatswood. The plan may have changed." |
| Cancelled leg | a trip is cancelled or skips a needed stop | "A train on this trip is cancelled. The plan has probably changed." |
| Finished | after the last arrival plus a margin | Level 1: "This trip was due to finish at 17:42". Level 2: "Arrived" when the position is at the destination |
| Expired | long after the trip | "This trip link has expired" (client side, from the snapshot times) |

Rules that matter:

- **Level 1 never says "arrived safely."** It has no way to know. It says "due to have arrived".
- A link is a snapshot of one plan. If the sharer re-plans or takes a different train, Level 1 can only notice that the feeds show a
  cancellation or a missed change, and then says the plan may have changed. Level 2 sends the new plan (see 7.5).
- Live data is refreshed every 30 s while the page is visible and paused when hidden, like the planner (`docs/live-delays.md`). The page
  shows the age of its data, and falls back to "Scheduled times only" when `/api/delays` fails.
- The ETA is the one `applyLive` already computes (`packages/realtime`): same code as the planner, so the two cannot disagree.
- Alerts: the page shows alerts that match the journey with the same matcher as the planner (`docs/service-alerts.md`). Station-level
  alerts match through parent stations (added in v34, `docs/service-alerts.md`); the snapshot carries stop ids, so the page also needs each
  stop's parent station id (the fourth element of `b` and `a` in 4.1) to match them.
- A leg whose trip id is not in the live feed shows "scheduled time". The first real run (v32) matched trip ids at 73% for Sydney Trains,
  90% for buses, 100% for Metro and ferries, 59% for CBD light rail, so some legs will honestly have no live delay.

### 3.3 Several recipients, and stopping

- One link can be sent to many people. There is no per-recipient tracking.
- Level 1 links **cannot be revoked** (they contain no live state); they just expire when the trip is over. Say so in the dialog.
- Level 2 has a **Stop sharing** button that deletes the stored record at once (7.4).

## 4. The link and what is in it (Level 1)

### 4.1 Snapshot

A versioned, compact JSON object, then deflated and base64url-encoded:

```text
{ v: 1,
  date: "20261207",                     // service date, local
  who?: "Sam",                           // optional, typed by the sharer
  legs: [
    { m: "rail", r: "T1", h?: "Berowra", // mode, route name, optional headsign
      t: "<realtime trip id>",
      b: ["<stop id>", "Central", 17.05, "<parent id>"], // board: stop id, display name, scheduled time (hours), parent station id if any
      a: ["<stop id>", "Chatswood", 17.31, "<parent id>"] },
    { m: "walk", min: 6 }                // walking: minutes only
  ] }
```

- **Included:** modes, route names, realtime trip ids, boarding and alighting stop ids and their parent station ids (so station alerts can be matched), place names and scheduled times, walking minutes.
- **Not included:** coordinates, street addresses, fares, the planner's search settings, any device or user id, the sharer's location.
- The recipient page needs **no timetable download**. Everything it shows comes from the snapshot plus `/api/delays` (up to 24 trip ids per
  request, which covers any journey), `/api/vehicles` and `/api/alerts`.
- Size: [Assumption, to measure] roughly 120 to 200 bytes per vehicle leg before compression. Target under 2,000 characters for a
  6-leg journey with 5 changes. Compression uses `CompressionStream` where available, otherwise a small bundled deflate
  (Unverified browser support).
- The page treats the payload as **untrusted**: validate version and length, cap leg count and string lengths, show every string as plain
  text (the same rule as alerts), ignore unknown fields.

### 4.2 Link style: both, switchable (decided in v34)

The owner wants both, with a switch. The same `packages/share` code builds and reads both forms, and the receiver page accepts either.

| | **Preview link** (path) | **Private link** (fragment) |
|---|---|---|
| Shape | `https://<base>/t/<payload>` | `https://<base>/t#<payload>` |
| Messages and other apps show a rich preview | Yes (section 5) | No, a plain link |
| The payload reaches the host | Yes: it is in the request path, so it appears in access logs | No: browsers never send the fragment |
| Needs a server function | Yes, the stateless preview function | No, a static page |
| Payload contents | place names, times, trip and stop ids; no coordinates | same |

- **Where the switch lives:** per share, in the Share dialog ("Show a preview in Messages", with one line saying what it costs: the trip details pass
  through the host). The **default** is a build setting, `VITE_SHARE_LINK_STYLE` = `preview` or `private`. [Proposed] default `preview`,
  because the owner asked for the Messages embed; the dialog states the trade-off either way.
- **A deployment can switch preview links off completely** (`VITE_SHARE_LINK_STYLE=private-only`): the switch is hidden, only fragment links
  are made, and the preview function is not deployed. Useful if the logs ever become a concern.
- **The preview carries less than the page:** the preview function only needs title text (names and planned time), so it can ignore the rest of the payload.

### 4.3 Domain (unconfirmed)

The domain is not decided, so it is **never written into code or into a link by hand**:

- One setting, `VITE_SHARE_BASE_URL`, read in exactly one function, `shareUrl(payload, style)`. When it is unset, links use the origin of the page
  the sharer is on (so local runs and the Vercel preview URL work with no setup).
- Links already sent keep working only while their domain still serves the app. When the domain changes later, the old domain must stay
  pointed at the same deployment, or redirect `/t` and `/t/*` to the new one with the fragment intact. Say this in the deploy notes.
- A short custom domain is nicer in a message but is not needed to start.

## 5. Messages

Three tiers, in the order to build them:

1. **Rich link preview (build this).** For preview-style links (4.2), `GET /t/<payload>` is answered by a tiny **stateless** Vercel function that decodes the payload and
   returns HTML with Open Graph tags (title such as "Sam's trip: Central to Wahroonga", description "Planned arrival 17:42", an
   image) and the page itself. Messages, WhatsApp, Slack and others build their preview from those tags (Unverified for each app). The
   preview is a snapshot taken when the message is sent: it shows the **planned** time and never updates. The live ETA is on the page
   after the recipient taps.
2. **Plain text plus link (always).** Works in any messenger and with SMS.
3. **iMessage app extension (optional, later).** A real Messages extension can send an interactive message that updates in place, so
   the bubble itself can show "3 min late". It is a native iOS target. The iPhone app is built with Expo and is **sidelined by
   instruction**; adding a native extension needs a config plugin or a prebuild (Unverified), so this is only worth doing if the
   iPhone app comes back.

Not possible with a plain link: a preview that keeps updating as the trip goes on.

## 6. On their phone

- **Web page is the main receiver.** No install, no account, no login. It must work well on a phone first: large text, one column,
  map below the summary.
- **Universal link (later).** With the iPhone app installed, the same `https://<domain>/t/...` link can open the app instead of the
  browser (an `apple-app-site-association` file on the domain; Unverified here). Without the app it opens the web page. The app
  would reuse the same decode and ETA code from `packages/share`.
- **Android:** web page only. There is no Android app.
- **Push notifications** ("Sam is 10 minutes late") need accounts or a push subscription and a server that watches trips. Out of
  scope for v1. Web Push exists but on iPhone needs the page added to the home screen (Unverified).

## 7. Level 2: live location

### 7.1 Flow

```text
sharer taps "Share my live location"
  -> OS location permission (web: only while the page is open; iPhone app: while using, background later)
  -> POST /api/share/start   returns { id, token }          (id = what recipients see, token = write secret)
  -> every 15 to 30 s:  PUT /api/share/<id>   (token)       { position, accuracy, plan version, state }
recipient page: GET /api/share/<id> every 15 to 30 s        -> latest record only
sharer taps Stop, or arrival, or expiry                     -> record deleted
```

### 7.2 The store

- One record per share, **latest position only**. No history, no breadcrumb trail.
- Time to live: journey end plus 30 minutes, hard maximum 6 hours, refreshed by updates but never beyond the maximum.
- Record size under 2 KB. Rate limits: start per client address, one update per 10 s per id.
- [Open] Where it lives: a free-tier key-value store from the Vercel Marketplace (Upstash Redis, Unverified limits and price), or the
  hosted database already planned for community reports (M6). A key-value store with expiry is the natural fit; the reports database
  would also need a cleanup job.

### 7.3 Who can do what

- `id` is random (at least 128 bits) and unguessable. Anyone with the link can **read**. That is the model and the dialog says so.
- `token` is a separate random secret, held only by the sharer's device and **stored hashed** on the server. Only the token can write or stop.
- No accounts. No way for a recipient to ask for or request someone's location (see 8).

### 7.4 Sharer controls

- A persistent **"Sharing live location"** banner with a **Stop** button while it is on.
- Stop deletes the record immediately. The link then says "Sharing stopped".
- Automatic stop: within about 100 m of the destination for a minute, at the journey's end, or at expiry.
- The sharer sees how many seconds ago the last update went out.
- Web: the page must stay open, and keep the screen awake (Screen Wake Lock, Unverified), which costs battery. If the browser suspends the
  page, updates stop and the recipient sees "Last seen 4 min ago".
- iPhone app (later): background location in a low-power mode (Unverified), which needs the background location permission and its
  App Store justification.

### 7.5 Recipient sees

- The sharer's dot with **accuracy circle** and age, the vehicle they are on, the route, ETA and delay.
- Anything older than about 90 s is shown as "last seen N min ago", never as live.
- If the sharer re-plans ("Find alternatives" in the planner), the app uploads the new plan with a higher plan version and the page
  switches to it and says "Plan changed".
- Underground and tunnel sections will often have no GPS (Unverified); the page falls back to the vehicle position and ETA.

## 8. Privacy and safety

- The architecture plan says no raw GPS leaves the phone by default (`docs/architecture-plan.md` section 8). Level 2 is a deliberate,
  narrow exception: **off by default, per share, never remembered between trips**, and the dialog states what is sent, who can see it
  and until when.
- A link is a capability: anyone who receives or forwards it can see the trip. Unguessable ids, expiry and Stop are the controls.
- Level 1 snapshots contain place names and times. "Hide exact start and end" exists because those can reveal home or work.
- **Sharer-initiated only.** There is no "request location" or "ask Sam to share" feature, and none should be added: it would make
  covert tracking easy.
- Nothing is stored for recipients: no accounts, no analytics on who opened a link.
- Server logs: Level 1 payloads appear in path logs (4.2); Level 2 ids and positions must not be written to logs.
- Live data is TfNSW's; showing it to a recipient is the same use as the planner. [Open] Check TfNSW's terms on redistribution before
  a public launch (`docs/tfnsw-data-sources.md`).
- Write a short plain-language privacy note when Level 2 is built. Not written yet.

## 9. Decisions and open questions

**Decided by the owner (v34):** both link styles, switchable (4.2); the domain is not confirmed, so it is a setting (4.3).

**Proposed (owner to confirm):** two levels with Level 1 first; no accounts; sharer-initiated only; web page is the primary receiver;
default link style `preview`; Level 1 wording never claims "arrived".

**Open:**

1. **Domain for links:** unconfirmed (4.3). Needed before the first real link is sent to someone else.
2. **Default link style:** `preview` (proposed) or `private`.
3. **Level 2 store** (7.2): Upstash through the Marketplace, or the community-reports database.
4. **Name shown:** typed by the sharer each time (proposed), or remembered?
5. **Expiry margin** after the last arrival (proposed 30 minutes for Level 2, and the Level 1 page says "finished" after the same margin).
6. **iMessage extension:** wanted at all? It depends on the iPhone app returning.
7. **Exact or approximate** position in Level 2. Proposed: exact, with an "approximate (about 200 m)" switch.
8. **Arrival notification** ("tell me when they arrive"): out of scope until there are push notifications.

## 10. What cannot be promised

- Level 1 cannot show where the person is, or confirm they arrived. It shows schedule, live delay and the planned vehicle's position.
- If the sharer gets on a different service from the plan, Level 1 is wrong until the feeds happen to show a problem.
- Sydney Trains positions only update between signal sections (`docs/vehicle-features.md` 2.1), so a train can look frozen.
- Data is up to about 45 s old: the proxy caches for 15 s and the page refreshes every 30 s.
- A web page can be suspended by the phone; only a native app can keep sending location in the background.
- A message preview is fixed at send time.

## 11. Where it fits

New milestone **M5b: trip sharing**. Level 1 depends only on things that exist (`packages/realtime`, `/api/delays`, `/api/vehicles`,
`/api/alerts`) and does not wait for M5 (live navigation). Level 2 needs the position layer M5 also needs, so build it once.

New pieces:

- `packages/share`: snapshot types, build, encode and decode, validation, state and ETA summary, message text. Pure TypeScript.
- `apps/web`: Share dialog (with the link style switch), and the receiver route, which reads both `/t/<payload>` and `/t#<payload>`.
- One `shareUrl(payload, style)` function that is the only user of `VITE_SHARE_BASE_URL` and `VITE_SHARE_LINK_STYLE`.
- `apps/proxy`: `api/t.js` (preview and page), later `api/share/*` for Level 2.

Order: 1) `packages/share` with tests. 2) Web share dialog and receiver page. 3) Preview function. 4) Level 2 store and endpoints.
5) Universal links with the iPhone app. 6) iMessage extension, if wanted.

## 12. Tests planned

- Snapshot: encode and decode round trip; unknown version rejected; oversize, malformed and HTML-containing strings handled; size under
  2,000 characters for the synthetic 6-leg journey.
- Golden test: ETA and delay from snapshot plus a fixture `/api/delays` response equal what `applyLive` gives on the full journey.
- One test per state in 3.2, and the "never says arrived" rule for Level 1.
- Both link styles decode to the same snapshot; `shareUrl` uses the base URL setting, falls back to the page origin, and never makes a path link when the
  deployment is `private-only`.
- Preview function: escapes text, returns Open Graph tags, answers 400 on a bad payload, never touches TfNSW.
- Level 2: token required to write, hashed at rest, expiry, rate limit, Stop deletes, positions older than 90 s are worded as "last seen".

## 13. Needs a real phone or real data first (add to `scripts/pending-tests.sh` when built)

- Send a link by Messages to a real iPhone: is a preview shown, with what text and image? Is a 1,500 character link truncated?
- Open the link on iPhone Safari and on Android Chrome.
- Compare the recipient page's ETA with the real arrival on about 10 trips, including some with a change.
- Universal link opens the app (after the app exists).
- Level 2: update rate and battery on a real trip, behaviour when the phone sleeps, and GPS in the city tunnel stations.
