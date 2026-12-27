import Foundation

/// Calls for the timetable data browser (M1, v133). The engine does every lookup (same functions as the web page /data.html).
extension EngineBridge {
    func dataOverview() async throws -> DataOverview { try await call("dataOverview", [String: String]()) }

    func dataStops(query: String, mode: String? = nil, limit: Int = 50) async throws -> [DataStopRow] {
        struct Args: Encodable { var q: String; var mode: String?; var limit: Int }
        let list: DataStopList = try await call("dataStops", Args(q: query, mode: mode, limit: limit))
        return list.stops
    }

    func dataStopsNear(lat: Double, lon: Double, limit: Int = 20) async throws -> [DataStopRow] {
        struct Args: Encodable { var lat: Double; var lon: Double; var limit: Int }
        let list: DataStopList = try await call("dataStops", Args(lat: lat, lon: lon, limit: limit))
        return list.stops
    }

    func dataRoutes(query: String, mode: String? = nil, limit: Int = 50) async throws -> [DataRouteRow] {
        struct Args: Encodable { var q: String; var mode: String?; var limit: Int }
        let list: DataRouteList = try await call("dataRoutes", Args(q: query, mode: mode, limit: limit))
        return list.routes
    }

    /// Hands one downloaded trip-updates feed to the engine, for the stop board last opened with `dataStop`. Call `dataStop` again to see the delays.
    func loadBrowseLiveFeed(_ data: Data, fetchedAt: Date) async throws -> LiveFeedLoad {
        try Self.decode(LiveFeedLoad.self, from: await invokeWithBytes("loadBrowseLiveFeed", data, extra: [fetchedAt.timeIntervalSince1970 * 1000]))
    }

    func dataStop(_ stop: Int, date: String, fromSec: Double) async throws -> DataStopBoard {
        struct Args: Encodable { var stop: Int; var date: String; var fromSec: Double }
        return try await call("dataStop", Args(stop: stop, date: date, fromSec: fromSec))
    }

    /// `nowSec` (seconds since midnight, Sydney) also lists the scheduled runs on the road now.
    func dataRoute(_ route: Int, date: String, nowSec: Double? = nil) async throws -> DataRoutePage {
        struct Args: Encodable { var route: Int; var date: String; var nowSec: Double? }
        return try await call("dataRoute", Args(route: route, date: date, nowSec: nowSec))
    }

    func dataAlerts(query: String = "", effect: String? = nil) async throws -> DataAlertList {
        struct Args: Encodable { var q: String; var effect: String? }
        return try await call("dataAlerts", Args(q: query, effect: effect))
    }

    func dataPatternTrips(_ pattern: Int, date: String) async throws -> DataTripList {
        struct Args: Encodable { var pattern: Int; var date: String }
        return try await call("dataPatternTrips", Args(pattern: pattern, date: date))
    }

    func dataTrip(pattern: Int, trip: Int) async throws -> DataTripPage {
        struct Args: Encodable { var pattern: Int; var trip: Int }
        return try await call("dataTrip", Args(pattern: pattern, trip: trip))
    }
}
