import XCTest
@testable import TransitPlanner

/// The timetable data browser on the iPhone (M1, v133): the replies decode, and the engine answers through JavaScriptCore the way
/// packages/bridge/test/bridge.test.ts says it does, on the fixture network (four stations on a line, a train every 10 minutes from 08:00).
final class DataBrowserTests: XCTestCase {
    private func loadedBridge() async throws -> EngineBridge {
        let bridge = try EngineBridge(bundle: Bundle(for: EngineBridge.self))
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "fixture-timetable", withExtension: "bin"), "fixture-timetable.bin missing: run apps/ios/scripts/prep.sh")
        _ = try await bridge.loadTimetable(try Data(contentsOf: url))
        return bridge
    }

    func testDecodesAStopBoard() throws {
        let json = #"""
        {"stop":{"stop":1,"id":"P1","name":"Beta Station","modes":["rail"],"patterns":2},"lat":-33.8,"lon":151.01,"wheelchair":"Not stated","parent":null,
         "siblings":[],"sites":[{"name":"Beta Station","lat":-33.8,"lon":151.01}],"routes":[{"route":0,"id":"R","shortName":"L1","longName":"Line","mode":"rail","patterns":2}],
         "departures":[{"pattern":0,"trip":3,"tripId":"F-3","time":"08:34","headsign":"Delta Wharf","serviceDate":"2026-12-08","route":"L1","mode":"rail","liveText":"5 min late","liveKind":"late"}],
         "live":{"feeds":[{"id":"sydneytrains","path":"/v2/gtfs/realtime/sydneytrains"}],"tripCount":1,"fetchedAtMs":0,"alerts":{"id":"alerts","path":"/v2/gtfs/alerts/all"}},
         "alerts":[{"id":"a1","effect":"DETOUR","label":"Detour","severity":"warn","header":"Trains run via the City Circle","url":"https://transportnsw.info/alerts"}],"alertsFetchedAtMs":0}
        """#
        let b = try JSONDecoder().decode(DataStopBoard.self, from: Data(json.utf8))
        XCTAssertEqual(b.stop.name, "Beta Station")
        XCTAssertEqual(b.stop.modeText, "rail")
        XCTAssertNil(b.parent)
        XCTAssertEqual(b.routes.first?.title, "L1")
        XCTAssertEqual(b.departures.first?.time, "08:34")
        XCTAssertEqual(b.departures.first?.liveText, "5 min late")
        XCTAssertEqual(b.live.feeds.count, 1)
        XCTAssertEqual(b.sites.count, 1)
        XCTAssertEqual(b.alerts.first?.header, "Trains run via the City Circle")
        XCTAssertNil(b.alerts.first?.description)
    }

    func testDecodesAnAlertListAndARunningRoute() throws {
        let alerts = #"""
        {"total":2,"fetchedAtMs":1796722800000,"feed":{"id":"alerts","path":"/v2/gtfs/alerts/all"},"effects":[{"effect":"detour","label":"Detour"}],
         "alerts":[{"id":"a1","effect":"detour","label":"Detour","severity":"warn","header":"Trains run via the City Circle","periods":[[1796722800,null],[null,1796800000]],
                    "routes":[{"route":0,"id":"R","shortName":"L1","longName":"Line","mode":"rail","patterns":2}],"stops":[{"stop":1,"name":"Beta Station","modes":["rail"]}],"moreStops":3,"runs":["F-3"]}]}
        """#
        let list = try JSONDecoder().decode(DataAlertList.self, from: Data(alerts.utf8))
        XCTAssertEqual(list.alerts.first?.periods.count, 2)
        XCTAssertNil(list.alerts[0].periods[0][1] ?? nil)
        XCTAssertEqual(list.alerts[0].periods[1][1], 1796800000)
        XCTAssertEqual(list.alerts[0].moreStops, 3)
        XCTAssertEqual(list.alerts[0].routes.first?.title, "L1")
    }

    func testBrowsesTheFixtureTimetable() async throws {
        let bridge = try await loadedBridge()
        let overview = try await bridge.dataOverview()
        XCTAssertEqual(overview.stops, 4)
        XCTAssertEqual(overview.byMode.first?.mode, "rail")

        let found = try await bridge.dataStops(query: "beta")
        XCTAssertEqual(found.map(\.name), ["Beta Station"])
        let none = try await bridge.dataStops(query: "beta", mode: "bus")
        XCTAssertTrue(none.isEmpty)

        let board = try await bridge.dataStop(found[0].stop, date: "2026-12-08", fromSec: 8 * 3600 + 30 * 60)
        XCTAssertFalse(board.departures.isEmpty)
        XCTAssertEqual(board.departures[0].liveText, "") // no feed loaded
        XCTAssertGreaterThan(board.live.tripCount, 0)
        XCTAssertGreaterThanOrEqual(board.departures[0].time, "08:30")

        let routes = try await bridge.dataRoutes(query: "l1")
        XCTAssertEqual(routes.count, 1)
        let page = try await bridge.dataRoute(routes[0].route, date: "2026-12-08")
        XCTAssertEqual(page.patterns.count, 2)
        XCTAssertTrue(page.alerts.isEmpty)
        let runs = try await bridge.dataPatternTrips(page.patterns[0].pattern, date: "2026-12-08")
        XCTAssertEqual(runs.total, 40)
        let trip = try await bridge.dataTrip(pattern: runs.trips[0].pattern, trip: runs.trips[0].trip)
        XCTAssertEqual(trip.stops.count, 4)
        XCTAssertEqual(runs.stops.count, 4)
        XCTAssertTrue(runs.line.isEmpty) // no shapes loaded
        let shapes = try await bridge.loadShapes(Data(#"{"formatVersion":1,"shapes":{}}"#.utf8))
        XCTAssertEqual(shapes.shapes, 0)
        XCTAssertFalse(board.sites.isEmpty)
        let alerts = try await bridge.dataAlerts()
        XCTAssertEqual(alerts.total, 0) // none loaded
        let onRoad = try await bridge.dataRoute(routes[0].route, date: "2026-12-08", nowSec: 8 * 3600 + 30 * 60)
        XCTAssertEqual(onRoad.running.count, 4)
        XCTAssertGreaterThan(onRoad.live.tripCount, 0)
    }

    func testABadStopIsAnErrorNotACrash() async throws {
        let bridge = try await loadedBridge()
        do {
            _ = try await bridge.dataStop(99, date: "2026-12-08", fromSec: 0)
            XCTFail("expected the engine to refuse stop 99")
        } catch {}
    }
}
