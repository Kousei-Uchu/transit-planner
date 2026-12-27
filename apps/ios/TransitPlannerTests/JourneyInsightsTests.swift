import XCTest
@testable import TransitPlanner

/// The bar, the labels and the follow icons from the visual pass (slice 5). Pure data: no timetable and no engine.
final class JourneyInsightsTests: XCTestCase {
    private func place(_ name: String) -> String { #"{"name":"\#(name)","lat":-33.9,"lon":151.2}"# }

    private func walk(_ from: Double, _ to: Double) -> String {
        #"{"kind":"walk","from":\#(place("A")),"to":\#(place("B")),"departSec":\#(from),"arriveSec":\#(to),"distanceM":100,"estimate":{"distanceM":100,"optimisticSec":1,"expectedSec":1,"conservativeSec":1,"confidence":0.5},"status":"scheduled"}"#
    }

    private func train(_ code: String, _ from: Double, _ to: Double) -> String {
        #"{"kind":"transit","routeId":"sydneytrains:\#(code)","routeShortName":"\#(code)","mode":"rail","tripId":"x","patternIndex":0,"from":\#(place("A")),"to":\#(place("B")),"departSec":\#(from),"arriveSec":\#(to),"stops":[\#(place("A")),\#(place("B"))],"status":"scheduled"}"#
    }

    private func journey(legs: [String], depart: Double, arrive: Double, transfers: Int = 0, walkSec: Double = 0) throws -> Journey {
        let json = """
        {"legs":[\(legs.joined(separator: ","))],"departSec":\(depart),"arriveSec":\(arrive),"durationSec":\(arrive - depart),
         "transfers":\(transfers),"walkSec":\(walkSec),"walkM":0,
         "arrivalRange":{"optimisticSec":\(arrive),"expectedSec":\(arrive),"conservativeSec":\(arrive)},"status":"scheduled"}
        """
        return try JSONDecoder().decode(Journey.self, from: Data(json.utf8))
    }

    private func fare(cents: Double, parts: Int = 1, complete: Bool = true) throws -> FareEstimate {
        let partsJSON = Array(repeating: "{}", count: parts).joined(separator: ",")
        let json = """
        {"tableId":"nsw-opal-2026","passenger":"adult","lowCents":\(cents),"expectedCents":\(cents),"highCents":\(cents),"uncertain":false,
         "airportFeeCents":0,"capped":false,"weeklyCapped":false,"complete":\(complete),"notes":[],"display":"$x","parts":[\(partsJSON)]}
        """
        return try JSONDecoder().decode(FareEstimate.self, from: Data(json.utf8))
    }

    // MARK: bar

    func testBarShowsWalkWaitAndVehicleInOrderAndAddsUpToOne() throws {
        // Walk 5 min, wait 5 min, train 10 min.
        let j = try journey(legs: [walk(0, 300), train("T4", 600, 1200)], depart: 0, arrive: 1200)
        let s = JourneyBar.segments(for: j)
        XCTAssertEqual(s.map(\.kind), [.walk, .wait, .transit])
        XCTAssertEqual(s.map(\.fraction).reduce(0, +), 1, accuracy: 1e-9)
        XCTAssertEqual(s[2].colorHex, "#005AA3", "the train takes its chart colour")
        XCTAssertGreaterThan(s[2].fraction, s[0].fraction, "the longer leg is the wider block")
    }

    func testBarDropsTinyGapsBetweenLegs() throws {
        let j = try journey(legs: [walk(0, 300), train("T1", 330, 900)], depart: 0, arrive: 900)
        XCTAssertEqual(JourneyBar.segments(for: j).map(\.kind), [.walk, .transit], "a 30 second gap is not a wait")
    }

    func testBarKeepsAVeryShortLegVisible() throws {
        let j = try journey(legs: [walk(0, 20), train("T1", 20, 3600)], depart: 0, arrive: 3600)
        let s = JourneyBar.segments(for: j)
        XCTAssertGreaterThan(s[0].fraction, 0.04)
        XCTAssertEqual(s.map(\.fraction).reduce(0, +), 1, accuracy: 1e-9)
    }

    func testBarIsEmptyWithoutLegsOrDuration() throws {
        XCTAssertTrue(JourneyBar.segments(for: try journey(legs: [], depart: 0, arrive: 0)).isEmpty)
        XCTAssertTrue(JourneyBar.segments(for: try journey(legs: [walk(100, 100)], depart: 100, arrive: 100)).isEmpty)
    }

    // MARK: labels

    func testLabelsNameTheBestOnEachMeasure() throws {
        let fast = try journey(legs: [train("T1", 0, 1200)], depart: 0, arrive: 1200, transfers: 1, walkSec: 600)
        let cheap = try journey(legs: [train("T1", 0, 1800)], depart: 0, arrive: 1800, transfers: 0, walkSec: 300)
        let labels = JourneyBadges.labels(journeys: [fast, cheap], fares: [try fare(cents: 500), try fare(cents: 300)])
        XCTAssertEqual(labels[0], ["Fastest"])
        XCTAssertEqual(labels[1], ["Cheapest", "Fewest changes"], "two labels at most, in a fixed order")
    }

    func testNoLabelsForOneJourneyOrForJourneysThatAreEqual() throws {
        let a = try journey(legs: [train("T1", 0, 1200)], depart: 0, arrive: 1200)
        XCTAssertEqual(JourneyBadges.labels(journeys: [a], fares: []), [[]])
        XCTAssertEqual(JourneyBadges.labels(journeys: [a, a], fares: []), [[], []])
    }

    func testCheapestIgnoresJourneysWithoutAFullPrice() throws {
        let a = try journey(legs: [train("T1", 0, 1200)], depart: 0, arrive: 1200, transfers: 1)
        let b = try journey(legs: [train("T1", 0, 1200)], depart: 0, arrive: 1200, transfers: 1)
        let c = try journey(legs: [train("T1", 0, 1200)], depart: 0, arrive: 1200, transfers: 1)
        let labels = JourneyBadges.labels(journeys: [a, b, c], fares: [try fare(cents: 100, complete: false), try fare(cents: 400), try fare(cents: 300)])
        XCTAssertEqual(labels.map { $0.contains("Cheapest") }, [false, false, true])
        let onePriced = JourneyBadges.labels(journeys: [a, b], fares: [try fare(cents: 100, parts: 0), try fare(cents: 400)])
        XCTAssertEqual(onePriced, [[], []], "one price is nothing to compare against")
    }

    // MARK: follow icons

    func testEveryStageHasAnIconAndUnknownOnesFallBack() {
        for stage in ["before", "walking", "waiting", "onboard", "arrived", "off-route", "not-now"] {
            XCTAssertNotEqual(FollowStyle.symbol(forStage: stage), "location.fill", stage)
        }
        XCTAssertEqual(FollowStyle.symbol(forStage: nil), "location.fill")
        XCTAssertEqual(FollowStyle.symbol(forStage: "something new"), "location.fill")
    }

    func testToneWarnsOnOffRouteTightAndMissed() {
        XCTAssertEqual(FollowStyle.tone(forStage: "off-route", riskLevel: nil), "warn")
        XCTAssertEqual(FollowStyle.tone(forStage: "walking", riskLevel: "tight"), "warn")
        XCTAssertEqual(FollowStyle.tone(forStage: "waiting", riskLevel: "missed"), "warn")
        XCTAssertEqual(FollowStyle.tone(forStage: "walking", riskLevel: "ok"), "ok")
        XCTAssertEqual(FollowStyle.tone(forStage: "arrived", riskLevel: nil), "done")
    }
}
