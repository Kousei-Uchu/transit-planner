import XCTest
@testable import TransitPlanner

/// Following a journey, without the engine or a real position: what is asked of the engine, what its reply decodes into, and
/// the places offered by the test controls.
final class FollowTests: XCTestCase {
    private func place(_ name: String, _ lat: Double) -> String { #"{"name":"\#(name)","lat":\#(lat),"lon":151}"# }

    private func journey() throws -> Journey {
        let json = """
        {"legs":[
          {"kind":"walk","from":\(place("Home", -33.80)),"to":\(place("Alpha Station", -33.81)),"departSec":30000,"arriveSec":30300,"distanceM":300,"estimate":{"distanceM":300,"optimisticSec":250,"expectedSec":300,"conservativeSec":360,"confidence":0.5},"status":"scheduled"},
          {"kind":"transit","from":\(place("Alpha Station", -33.81)),"to":\(place("Gamma Station", -33.83)),"departSec":30300,"arriveSec":30900,
           "routeId":"R","routeShortName":"T1","mode":"rail","tripId":"F-1","stops":[],"patternIndex":0,"status":"scheduled"},
          {"kind":"walk","from":\(place("Gamma Station", -33.83)),"to":\(place("Work", -33.84)),"departSec":30900,"arriveSec":31200,"distanceM":250,"estimate":{"distanceM":300,"optimisticSec":250,"expectedSec":300,"conservativeSec":360,"confidence":0.5},"status":"scheduled"}
        ],"departSec":30000,"arriveSec":31200,"durationSec":1200,"transfers":0,"walkSec":600,"walkM":550,
         "arrivalRange":{"optimisticSec":31200,"expectedSec":31200,"conservativeSec":31200},"status":"scheduled"}
        """
        return try JSONDecoder().decode(Journey.self, from: Data(json.utf8))
    }

    func testTheTestControlsListEachPlaceOnce() throws {
        let names = FollowPoints.places(try journey()).map(\.name)
        XCTAssertEqual(names, ["Home", "Alpha Station", "Gamma Station", "Work"])
    }

    func testTheRequestUsesTheRealPositionAndClockUnlessPretending() throws {
        let now = Date(timeIntervalSince1970: 1_796_722_800)
        let fix = LocationFeed.Fix(lat: -33.81, lon: 151, accuracyM: 12, at: now)
        XCTAssertNil(FollowPoints.request(index: 0, fix: nil, pretend: nil, pretendSec: nil, now: now), "no position yet, nothing to ask")
        let real = try XCTUnwrap(FollowPoints.request(index: 1, fix: fix, pretend: nil, pretendSec: nil, now: now))
        XCTAssertEqual(real, TrackRequest(index: 1, lat: -33.81, lon: 151, accuracyM: 12, nowMs: 1_796_722_800_000, timeSec: nil))
        let stop = FollowPoints.places(try journey())[2]
        let fake = try XCTUnwrap(FollowPoints.request(index: 1, fix: fix, pretend: stop, pretendSec: 30_600, now: now))
        XCTAssertEqual(fake.lat, -33.83)
        XCTAssertEqual(fake.timeSec, 30_600)
        XCTAssertNil(fake.nowMs)
    }

    func testTheEngineReplyDecodes() throws {
        let json = #"""
        {"stage":"waiting","text":"Board the T1 at Alpha Station at 08:25. It is a tight connection.","legIndex":1,"etaSec":31200,"clockSec":30180,
         "risk":{"level":"tight","slackSec":90,"legIndex":1,"text":"Connection is tight"},
         "replan":{"reason":"missed-vehicle","text":"The vehicle has left.","from":{"lat":-33.81,"lon":151,"name":"Alpha Station"},"readyAtSec":30400}}
        """#
        let s = try JSONDecoder().decode(TrackState.self, from: Data(json.utf8))
        XCTAssertEqual(s.stage, "waiting")
        XCTAssertEqual(s.risk?.level, "tight")
        XCTAssertEqual(s.replan?.from.name, "Alpha Station")
        let arrived = try JSONDecoder().decode(TrackState.self, from: Data(#"{"stage":"arrived","text":"You have arrived.","etaSec":1,"clockSec":2}"#.utf8))
        XCTAssertNil(arrived.legIndex)
        XCTAssertNil(arrived.risk)
        let notNow = try JSONDecoder().decode(TrackState.self, from: Data(#"{"stage":"not-now","text":"This journey is not happening now.","etaSec":1,"clockSec":2,"notNow":true}"#.utf8))
        XCTAssertEqual(notNow.notNow, true)
    }

    func testSlackAndPretendClockInWords() {
        XCTAssertEqual(FollowView.slack(90), "2 min to spare")
        XCTAssertEqual(FollowView.slack(-200), "3 min short")
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Australia/Sydney")!
        let half8 = calendar.date(from: DateComponents(year: 2026, month: 12, day: 8, hour: 8, minute: 30))!
        let after12 = calendar.date(from: DateComponents(year: 2026, month: 12, day: 9, hour: 0, minute: 30))!
        XCTAssertEqual(FollowView.pretendClock(half8), 30_600)
        XCTAssertEqual(FollowView.pretendClock(after12), 86_400 + 1_800)
    }
}
