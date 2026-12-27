import XCTest
@testable import TransitPlanner

/// The map data and the colours the journey screen uses. These need no timetable, only the Swift types.
final class JourneyMapTests: XCTestCase {
    private func place(_ name: String, _ lat: Double, _ lon: Double) -> String {
        #"{"name":"\#(name)","lat":\#(lat),"lon":\#(lon)}"#
    }

    /// Walk, then a train over three stops, then a walk.
    private func journey() throws -> Journey {
        let a = place("Start", -33.90, 151.10), b = place("Central", -33.88, 151.21), c = place("Mid", -33.87, 151.22)
        let d = place("Town Hall", -33.873, 151.207), e = place("End", -33.86, 151.20)
        let json = """
        {"legs":[
          {"kind":"walk","from":\(a),"to":\(b),"departSec":30000,"arriveSec":30300,"distanceM":300,
           "estimate":{"distanceM":300,"optimisticSec":250,"expectedSec":300,"conservativeSec":360,"confidence":0.5},"status":"scheduled"},
          {"kind":"transit","routeId":"sydneytrains:T4","routeShortName":"T4","mode":"rail","tripId":"x","patternIndex":0,
           "from":\(b),"to":\(d),"departSec":30600,"arriveSec":31200,"stops":[\(b),\(c),\(d)],"status":"scheduled"},
          {"kind":"walk","from":\(d),"to":\(e),"departSec":31260,"arriveSec":31500,"distanceM":200,
           "estimate":{"distanceM":200,"optimisticSec":200,"expectedSec":240,"conservativeSec":300,"confidence":0.5},"status":"scheduled"}
        ],"departSec":30000,"arriveSec":31500,"durationSec":1500,"transfers":0,"walkSec":540,"walkM":500,
          "arrivalRange":{"optimisticSec":31400,"expectedSec":31500,"conservativeSec":31600},"status":"scheduled"}
        """
        return try JSONDecoder().decode(Journey.self, from: Data(json.utf8))
    }

    func testOneLinePerLegDrawnInOrder() throws {
        let g = JourneyGeometry(journey: try journey())
        XCTAssertEqual(g.lines.count, 3)
        XCTAssertEqual(g.lines.map(\.isWalk), [true, false, true])
        XCTAssertEqual(g.lines[1].coords.count, 3, "a train leg is drawn through every stop")
        XCTAssertEqual(g.lines[1].colorHex, "#005AA3", "T4 uses the chart colour")
    }

    func testARideFollowsItsShapeWhenThereIsOne() throws {
        let shape = [Point(lat: -33.88, lon: 151.21), Point(lat: -33.875, lon: 151.23), Point(lat: -33.874, lon: 151.215), Point(lat: -33.873, lon: 151.207)]
        let g = JourneyGeometry(journey: try journey(), paths: [1: shape])
        XCTAssertEqual(g.lines[1].coords.count, 4)
        XCTAssertEqual(g.lines[1].coords[1].lon, 151.23)
        XCTAssertEqual(g.lines[0].coords.count, 2, "the walk keeps its straight line")
    }

    func testMarkersAreStartChangesAndEnd() throws {
        let g = JourneyGeometry(journey: try journey())
        XCTAssertEqual(g.markers.map(\.kind), [.start, .change, .change, .end])
        XCTAssertEqual(g.markers.first?.name, "Start")
        XCTAssertEqual(g.markers.last?.name, "End")
    }

    func testRegionCoversEverythingWithPadding() throws {
        let r = JourneyGeometry(journey: try journey()).region
        XCTAssertEqual(r.centerLat, (-33.90 + -33.86) / 2, accuracy: 1e-9)
        XCTAssertEqual(r.centerLon, (151.10 + 151.22) / 2, accuracy: 1e-9)
        XCTAssertGreaterThan(r.latSpan, 0.04)
        XCTAssertGreaterThan(r.lonSpan, 0.12)
    }

    func testRouteColours() {
        XCTAssertEqual(RouteStyle.hex(mode: "metro", shortName: "M1", routeId: "metro:1"), "#168388")
        XCTAssertEqual(RouteStyle.hex(mode: "ferry", shortName: "F1", routeId: "ferries:F1"), "#00774B")
        XCTAssertEqual(RouteStyle.hex(mode: "tram", shortName: "L2", routeId: "lightrail:L2"), "#DD1E25")
        XCTAssertEqual(RouteStyle.hex(mode: "rail", shortName: "CCN", routeId: "sydneytrains:CCN"), "#D11F2F")
        XCTAssertEqual(RouteStyle.hex(mode: "rail", shortName: "XPT", routeId: "nswtrains:XPT"), "#F6891F", "regional train")
        XCTAssertEqual(RouteStyle.hex(mode: "bus", shortName: "391", routeId: "buses:391"), "#1d4ed8")
        XCTAssertEqual(RouteStyle.hex(mode: "bus", shortName: "T1", routeId: "buses:T1"), "#1d4ed8", "a bus called T1 is not the T1 train")
    }

    func testTextColourReadsOnTheBackground() {
        XCTAssertEqual(RouteStyle.textHex(on: "#005AA3"), "#ffffff")
        XCTAssertEqual(RouteStyle.textHex(on: "#F99D1C"), "#111827")
        XCTAssertEqual(RouteStyle.rgb("nonsense"), [0.5, 0.5, 0.5])
    }
}
