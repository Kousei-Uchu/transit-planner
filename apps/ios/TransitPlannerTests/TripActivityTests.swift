import XCTest
@testable import TransitPlanner

/// M18 step N2: what the Live Activity is told, and that the app was built able to show one.
final class TripActivityTests: XCTestCase {
    private func state(_ stage: String, risk: TrackRisk? = nil) -> TrackState {
        TrackState(stage: stage, text: "Walk to Central", legIndex: 0, etaSec: 61_920, clockSec: 61_200, risk: risk, replan: nil, notNow: nil)
    }

    func testNoPositionYet() {
        let c = TripActivityContent.make(state: nil, hasJourney: true, progress: 0, minutesLeft: nil)
        XCTAssertEqual(c.headline, "Waiting for your position\u{2026}")
        XCTAssertNil(c.eta)
        XCTAssertEqual(c.tone, "ok")
    }

    func testWalkingWithATightConnection() {
        let risk = TrackRisk(level: "tight", slackSec: 60, legIndex: 1, text: "Tight connection")
        let c = TripActivityContent.make(state: state("walking", risk: risk), hasJourney: true, progress: 0.333, minutesLeft: 12)
        XCTAssertEqual(c.headline, "Walk to Central")
        XCTAssertEqual(c.detail, "Tight connection")
        XCTAssertEqual(c.eta, "17:12")
        XCTAssertEqual(c.minutesLeft, 12)
        XCTAssertEqual(c.progress, 0.34, accuracy: 0.0001)
        XCTAssertEqual(c.tone, "warn")
    }

    func testArrivedIsFullAndHasNoMinutes() {
        let c = TripActivityContent.make(state: state("arrived"), hasJourney: true, progress: 0.9, minutesLeft: 0)
        XCTAssertEqual(c.progress, 1)
        XCTAssertNil(c.minutesLeft)
        XCTAssertEqual(c.tone, "done")
    }

    func testAChangedPlanSaysSo() {
        let c = TripActivityContent.make(state: state("walking"), hasJourney: false, progress: 0.5, minutesLeft: 3)
        XCTAssertEqual(c.tone, "warn")
        XCTAssertNil(c.minutesLeft)
    }

    func testLiveActivitiesAreDeclaredAndTheExtensionIsInTheApp() throws {
        let app = Bundle(identifier: "local.transitplanner.app") ?? Bundle.main
        XCTAssertEqual(app.object(forInfoDictionaryKey: "NSSupportsLiveActivities") as? Bool, true)
        let plugIns = try XCTUnwrap(app.builtInPlugInsURL)
        XCTAssertTrue(FileManager.default.fileExists(atPath: plugIns.appendingPathComponent("TransitPlannerLive.appex").path))
    }
}

/// The footpath replaces the straight line on the map (v121).
final class WalkLineTests: XCTestCase {
    func testRoutedPathIsDrawnForItsLeg() {
        let a = Place(name: "A", lat: -33.9, lon: 151.2, stopId: nil, parentStopId: nil)
        let b = Place(name: "B", lat: -33.901, lon: 151.202, stopId: nil, parentStopId: nil)
        let estimate = WalkEstimate(distanceM: 250, optimisticSec: 180, expectedSec: 200, conservativeSec: 240, confidence: 1)
        let leg = Leg.walk(WalkLeg(from: a, to: b, departSec: 0, arriveSec: 200, distanceM: 250, estimate: estimate, status: "predicted"))
        let journey = Journey(legs: [leg], departSec: 0, arriveSec: 200, durationSec: 200, transfers: 0, walkSec: 200, walkM: 250,
                              arrivalRange: TimeRange(optimisticSec: 180, expectedSec: 200, conservativeSec: 240), status: "predicted")
        XCTAssertEqual(JourneyGeometry(journey: journey).lines[0].coords.count, 2)
        let path = [Point(lat: a.lat, lon: a.lon, name: nil), Point(lat: -33.9, lon: 151.202, name: nil), Point(lat: b.lat, lon: b.lon, name: nil)]
        XCTAssertEqual(JourneyGeometry(journey: journey, paths: [0: path]).lines[0].coords.count, 3)
    }
}
