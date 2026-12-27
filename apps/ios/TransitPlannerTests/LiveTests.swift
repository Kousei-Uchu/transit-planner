import XCTest
@testable import TransitPlanner

/// Live-data wiring that needs no network and no timetable: what is asked of TfNSW, and what the engine's reply decodes into.
final class LiveTests: XCTestCase {
    func testTheFeedRequestCarriesTheKeyOnlyInTheHeader() throws {
        let request = try XCTUnwrap(LiveClient.request(path: "/v2/gtfs/realtime/sydneytrains", key: "  abc123\n"))
        XCTAssertEqual(request.url?.absoluteString, "https://api.transport.nsw.gov.au/v2/gtfs/realtime/sydneytrains")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "apikey abc123")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "application/x-google-protobuf")
        XCTAssertFalse(request.url?.absoluteString.contains("abc123") ?? true, "the key must never be in the address")
    }

    func testAPathWithATrailingSlashStillBuilds() throws {
        let request = try XCTUnwrap(LiveClient.request(path: "/v1/gtfs/realtime/regionbuses/", key: "k"))
        XCTAssertEqual(request.url?.absoluteString, "https://api.transport.nsw.gov.au/v1/gtfs/realtime/regionbuses/")
    }

    func testLiveNeedsAndSummariesDecode() throws {
        let needs = try JSONDecoder().decode(LiveNeeds.self, from: Data(#"{"feeds":[{"id":"sydneytrains","path":"/v2/gtfs/realtime/sydneytrains"}],"tripIds":["F-0"]}"#.utf8))
        XCTAssertEqual(needs.feeds.first?.id, "sydneytrains")
        XCTAssertEqual(needs.tripIds, ["F-0"])

        let json = #"""
        {"summaries":[
          {"severity":"info","note":"Arriving 4 min late","arriveSec":31740,"arriveDelaySec":240,"coverage":"full",
           "legs":[{"index":1,"note":"4 min late","departSec":30840,"arriveSec":31440,"cancelled":false}]},
          {"severity":"none","arriveSec":31500,"arriveDelaySec":0,"coverage":"none","legs":[]},
          {"severity":"bad","note":"A service on this journey is cancelled.","disruption":"The T1 from Central is cancelled.","arriveSec":31500,"arriveDelaySec":0,"coverage":"full",
           "legs":[{"index":1,"note":"Cancelled","departSec":30600,"arriveSec":31200,"cancelled":true}]}
        ],"fetchedAtMs":1796722800000}
        """#
        let result = try JSONDecoder().decode(LiveSummaries.self, from: Data(json.utf8))
        XCTAssertEqual(result.summaries.count, 3)
        XCTAssertTrue(result.summaries[0].hasLiveData)
        XCTAssertFalse(result.summaries[1].hasLiveData)
        XCTAssertNil(result.summaries[1].note)
        XCTAssertEqual(result.summaries[2].disruption, "The T1 from Central is cancelled.")
        XCTAssertTrue(result.summaries[2].legs[0].cancelled)
    }

    func testAlertsDecodeAndOlderRepliesStillDecode() throws {
        let needs = try JSONDecoder().decode(LiveNeeds.self, from: Data(#"{"feeds":[],"tripIds":["F-0"],"alerts":{"id":"alerts","path":"/v2/gtfs/alerts/all"},"alertsFetchedAtMs":0}"#.utf8))
        XCTAssertEqual(needs.alerts?.path, "/v2/gtfs/alerts/all")

        let json = #"""
        {"summaries":[
          {"severity":"none","arriveSec":31500,"arriveDelaySec":0,"coverage":"none","legs":[],
           "alerts":[{"id":"a1","effect":"no_service","label":"No service","severity":"bad","reason":"route","header":"No trains Central to Redfern",
                      "description":"Buses replace trains.","url":"https://transportnsw.info/alerts","legIndexes":[1]},
                     {"id":"a2","effect":"other","label":"Notice","severity":"info","reason":"stop","header":"Lift out of order","url":"javascript:alert(1)","legIndexes":[3]}],
           "alertSeverity":"bad","alertNote":"2 service alerts (1 with no service)"}
        ],"fetchedAtMs":0,"alertsFetchedAtMs":1796722800000}
        """#
        let result = try JSONDecoder().decode(LiveSummaries.self, from: Data(json.utf8))
        let s = try XCTUnwrap(result.summaries.first)
        XCTAssertFalse(s.hasLiveData, "alerts alone are not live times")
        XCTAssertEqual(s.alertList.count, 2)
        XCTAssertEqual(s.alertNote, "2 service alerts (1 with no service)")
        XCTAssertEqual(s.alerts(forLeg: 1).map(\.id), ["a1"])
        XCTAssertTrue(s.alerts(forLeg: 0).isEmpty)
        XCTAssertEqual(s.alertList[0].link?.absoluteString, "https://transportnsw.info/alerts")
        XCTAssertNil(s.alertList[1].link, "only web links open")

        // A reply from the v71 engine script has no alert fields.
        let old = try JSONDecoder().decode(LiveSummary.self, from: Data(#"{"severity":"none","arriveSec":1,"arriveDelaySec":0,"coverage":"none","legs":[]}"#.utf8))
        XCTAssertTrue(old.alertList.isEmpty)
        XCTAssertNil(old.alertNote)
    }

    func testAlertsAreDownloadedAtMostEveryFiveMinutes() {
        let now = Date(timeIntervalSince1970: 1_796_722_800)
        XCTAssertTrue(PlannerModel.alertsDue(lastFetchedMs: 0, now: now))
        XCTAssertFalse(PlannerModel.alertsDue(lastFetchedMs: (now.timeIntervalSince1970 - 60) * 1000, now: now))
        XCTAssertTrue(PlannerModel.alertsDue(lastFetchedMs: (now.timeIntervalSince1970 - 300) * 1000, now: now))
    }

    func testSeverityColoursAreDistinct() {
        XCTAssertNotEqual(LiveColor.of("bad"), LiveColor.of("info"))
        XCTAssertNotEqual(LiveColor.of("warn"), LiveColor.of("bad"))
    }

    func testErrorsAreInPlainWords() {
        XCTAssertTrue(LiveError.noKey.localizedDescription.contains("Settings"))
        XCTAssertTrue(LiveError.rejected.localizedDescription.contains("key"))
        XCTAssertEqual(LiveError.http(500).localizedDescription, "Transport for NSW answered HTTP 500.")
    }
}
