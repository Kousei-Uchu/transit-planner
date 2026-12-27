import Foundation

// The timetable data browser (M1, v133). Shapes of the engine's `data*` replies (packages/bridge/src/index.ts). Times arrive as text.

struct DataStopRow: Decodable, Identifiable, Hashable {
    var stop: Int
    var id_: String
    var name: String
    var modes: [String]
    var patterns: Int
    var meters: Int?
    var id: Int { stop }
    enum CodingKeys: String, CodingKey { case stop, id_ = "id", name, modes, patterns, meters }
    var modeText: String { modes.joined(separator: ", ") }
}

struct DataRouteRow: Decodable, Identifiable, Hashable {
    var route: Int
    var id_: String
    var shortName: String
    var longName: String
    var mode: String
    var patterns: Int
    var id: Int { route }
    enum CodingKeys: String, CodingKey { case route, id_ = "id", shortName, longName, mode, patterns }
    var title: String { shortName.isEmpty ? longName : shortName }
}

struct DataOverview: Decodable {
    struct Coverage: Decodable { var from: String; var to: String }
    struct ModeRow: Decodable, Identifiable { var mode: String; var routes: Int; var trips: Int; var stops: Int; var id: String { mode } }
    struct FeedRow: Decodable, Identifiable { var feed: String; var stops: Int; var routes: Int; var id: String { feed } }
    var generatedAt: String
    var stops: Int
    var routes: Int
    var patterns: Int
    var trips: Int
    var services: Int
    var coverage: Coverage?
    var byMode: [ModeRow]
    var byFeed: [FeedRow]
}

struct DataStopList: Decodable { var stops: [DataStopRow] }
struct DataRouteList: Decodable { var routes: [DataRouteRow] }

struct DataDeparture: Decodable, Identifiable {
    var pattern: Int
    var trip: Int
    var tripId: String
    var time: String
    var headsign: String
    var serviceDate: String
    var route: String
    var mode: String
    /// Live status once a trip-updates feed has been loaded: "5 min late", "Cancelled", or empty. `liveKind` is none, ok, late or bad.
    var liveText: String
    var liveKind: String
    var id: String { "\(tripId)|\(serviceDate)" }
}

/// One service alert on a stop or route page, as text.
struct DataAlert: Decodable, Identifiable, Hashable {
    var id: String
    var effect: String
    var label: String
    var severity: String
    var header: String
    var description: String?
    var url: String?
}

/// What to download for live information on a page, and what is already held.
struct DataFeedRef: Decodable { var id: String; var path: String }
struct DataLiveNeeds: Decodable {
    var feeds: [DataFeedRef]
    var tripCount: Int
    var fetchedAtMs: Double
    var alerts: DataFeedRef
}

/// A named point for the small map.
struct DataSite: Decodable, Identifiable, Hashable {
    var name: String
    var lat: Double
    var lon: Double
    var id: String { "\(name)|\(lat)|\(lon)" }
}

struct DataStopBoard: Decodable {
    var stop: DataStopRow
    var lat: Double
    var lon: Double
    var wheelchair: String
    var parent: String?
    var siblings: [DataStopRow]
    var sites: [DataSite]
    var routes: [DataRouteRow]
    var departures: [DataDeparture]
    var live: DataLiveNeeds
    var alerts: [DataAlert]
    var alertsFetchedAtMs: Double
}

struct DataPatternRow: Decodable, Identifiable {
    var pattern: Int
    var firstStop: String
    var lastStop: String
    var stopCount: Int
    var totalTrips: Int
    var tripsOnDate: Int
    var first: String?
    var last: String?
    var id: Int { pattern }
}

struct DataRoutePage: Decodable {
    var route: DataRouteRow
    var alerts: [DataAlert]
    var alertsFetchedAtMs: Double
    var alertsFeed: DataFeedRef
    var running: [DataRunning]
    var live: DataLiveNeeds
    var patterns: [DataPatternRow]
}

/// A scheduled run that is on the road now, with its live status once a feed is loaded.
struct DataRunning: Decodable, Identifiable {
    var pattern: Int
    var trip: Int
    var tripId: String
    var start: String
    var end: String
    var headsign: String
    var serviceDate: String
    var liveText: String
    var liveKind: String
    var id: String { "\(tripId)|\(serviceDate)" }
}

/// An alert on the all-alerts page: the text, when it is active and what it names.
struct DataAlertFull: Decodable, Identifiable {
    struct AlertStop: Decodable, Identifiable { var stop: Int; var name: String; var modes: [String]; var id: Int { stop } }
    var id: String
    var effect: String
    var label: String
    var severity: String
    var header: String
    var description: String?
    var url: String?
    /// [start, end] in seconds since 1970; null means open-ended. No entries means always active.
    var periods: [[Double?]]
    var routes: [DataRouteRow]
    var stops: [AlertStop]
    var moreStops: Int
    var runs: [String]
}

struct DataAlertList: Decodable {
    struct Effect: Decodable, Identifiable { var effect: String; var label: String; var id: String { effect } }
    var total: Int
    var fetchedAtMs: Double
    var feed: DataFeedRef
    var effects: [Effect]
    var alerts: [DataAlertFull]
}

struct DataTripRow: Decodable, Identifiable {
    var pattern: Int
    var trip: Int
    var tripId: String
    var start: String
    var end: String
    var id: String { tripId }
}

struct DataTripList: Decodable { var total: Int; var stops: [DataSite]; var line: [Point]; var trips: [DataTripRow] }
struct ShapesLoad: Decodable { var shapes: Int }

struct DataTripStop: Decodable, Identifiable {
    var position: Int
    var stop: Int
    var name: String
    var lat: Double
    var lon: Double
    var arrive: String
    var depart: String
    var id: Int { position }
}

struct DataTripPage: Decodable {
    /// The route's real path; empty when there is no shape for it.
    var line: [Point]
    struct Service: Decodable { var id: String; var days: String; var from: String; var to: String; var extraDays: Int; var removedDays: Int }
    var tripId: String
    var route: DataRouteRow
    var service: Service?
    var stops: [DataTripStop]
}
