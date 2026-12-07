"""
Writes sample-alerts.pb with Google's official gtfs-realtime-bindings, so apps/proxy/test/decode-alerts.test.ts checks our
inline schema's field numbers against the real definition.

  pip install gtfs-realtime-bindings
  python3 apps/proxy/test/fixtures/make-alerts-fixture.py

The tests treat "now" as the header timestamp plus one second. Every alert is described next to its test expectation.
"""
from pathlib import Path
from google.transit import gtfs_realtime_pb2 as g

T0 = 1796601600  # 2026-12-07 00:00:00 UTC; the tests use it as "now"
HOUR = 3600
DAY = 86400

feed = g.FeedMessage()
feed.header.gtfs_realtime_version = "2.0"
feed.header.timestamp = T0


def alert(id_, effect, header, entities, periods=(), description=None, url=None, french_first=False, deleted=False):
    e = feed.entity.add()
    e.id = id_
    if deleted:
        e.is_deleted = True
    a = e.alert
    a.effect = effect
    for start, end in periods:
        p = a.active_period.add()
        if start is not None:
            p.start = start
        if end is not None:
            p.end = end
    for ent in entities:
        s = a.informed_entity.add()
        if "agency" in ent:
            s.agency_id = ent["agency"]
        if "route" in ent:
            s.route_id = ent["route"]
        if "route_type" in ent:
            s.route_type = ent["route_type"]
        if "trip" in ent:
            s.trip.trip_id = ent["trip"]
            if "start_date" in ent:
                s.trip.start_date = ent["start_date"]
        if "stop" in ent:
            s.stop_id = ent["stop"]

    def text(target, value, fr):
        if french_first:
            t = target.translation.add(); t.text = fr; t.language = "fr"
        t = target.translation.add(); t.text = value; t.language = "en"

    text(a.header_text, header, "En francais: " + header)
    if description is not None:
        text(a.description_text, description, "En francais: " + description)
    if url is not None:
        t = a.url.translation.add(); t.text = url; t.language = "en"


alert("a1", g.Alert.DETOUR, "Detour on R1", [{"route": "R1"}], [(T0 - HOUR, T0 + 2 * HOUR)], "Buses detour via Main St.", "https://transport.example/a1", french_first=True)
alert("a2", g.Alert.NO_SERVICE, "R2 does not stop at S9", [{"route": "R2", "stop": "S9"}], [], None)
alert("a3", g.Alert.ACCESSIBILITY_ISSUE, "Lift out at S2", [{"stop": "S2"}], [(T0 + 5 * DAY, T0 + 6 * DAY)])
alert("a4", g.Alert.SIGNIFICANT_DELAYS, "Rail delays", [{"route_type": 2}], [(T0 - 100, None)])
alert("a5", g.Alert.NO_SERVICE, "Expired works", [{"route": "R1"}], [(T0 - 2 * HOUR, T0 - HOUR)])
alert("a6", g.Alert.OTHER_EFFECT, "Agency-wide notice", [{"agency": "x"}], [])
alert("a7", g.Alert.REDUCED_SERVICE, "Trip T1 reduced " + "x" * 400, [{"trip": "T1", "start_date": "20261207"}], [], "d" * 1500, "javascript:alert(1)")
alert("a8", g.Alert.NO_SERVICE, "Deleted", [{"route": "R1"}], [], deleted=True)
alert("a9", g.Alert.NO_SERVICE, "Nothing informed", [], [])

out = Path(__file__).with_name("sample-alerts.pb")
out.write_bytes(feed.SerializeToString())
print(f"wrote {out} ({out.stat().st_size} bytes, {len(feed.entity)} entities)")
