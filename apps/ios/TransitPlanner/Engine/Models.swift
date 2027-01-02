import Foundation

// Swift mirrors of the bridge's JSON (packages/bridge/src/index.ts, packages/engine/src/types.ts, multistop.ts).
// Times are seconds since local midnight of the query date and may pass 86,400. Numbers are Double because the
// engine's JSON does not promise whole numbers. Unknown keys are ignored, so new engine fields do not break decoding.

struct Point: Codable, Hashable {
    var lat: Double
    var lon: Double
    var name: String?
}

struct Place: Codable, Hashable {
    var name: String
    var lat: Double
    var lon: Double
    var stopId: String?
    var parentStopId: String?
}

struct TimeRange: Codable, Hashable {
    var optimisticSec: Double
    var expectedSec: Double
    var conservativeSec: Double
}

struct WalkEstimate: Codable, Hashable {
    var distanceM: Double
    var optimisticSec: Double
    var expectedSec: Double
    var conservativeSec: Double
    var confidence: Double
}

struct WalkLeg: Codable, Hashable {
    var from: Place
    var to: Place
    var departSec: Double
    var arriveSec: Double
    var distanceM: Double
    var estimate: WalkEstimate
    var status: String
}

struct TransitLeg: Codable, Hashable {
    var routeId: String
    var routeShortName: String
    /// tram, metro, rail, bus, ferry or other.
    var mode: String
    var tripId: String
    var patternIndex: Int
    /// -1 for a run of the previous service day that is still going after midnight.
    var serviceDayOffset: Int?
    var from: Place
    var to: Place
    var departSec: Double
    var arriveSec: Double
    var stops: [Place]
    var status: String
}

enum Leg: Decodable, Hashable {
    case walk(WalkLeg)
    case transit(TransitLeg)

    private enum Key: String, CodingKey { case kind }

    init(from decoder: Decoder) throws {
        let kind = try decoder.container(keyedBy: Key.self).decode(String.self, forKey: .kind)
        switch kind {
        case "walk": self = .walk(try WalkLeg(from: decoder))
        case "transit": self = .transit(try TransitLeg(from: decoder))
        default:
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Unknown leg kind \(kind)"))
        }
    }

    var from: Place { switch self { case .walk(let l): return l.from; case .transit(let l): return l.from } }
    var to: Place { switch self { case .walk(let l): return l.to; case .transit(let l): return l.to } }
    var departSec: Double { switch self { case .walk(let l): return l.departSec; case .transit(let l): return l.departSec } }
    var arriveSec: Double { switch self { case .walk(let l): return l.arriveSec; case .transit(let l): return l.arriveSec } }
}

struct Journey: Decodable, Hashable {
    var legs: [Leg]
    var departSec: Double
    var arriveSec: Double
    var durationSec: Double
    var transfers: Int
    var walkSec: Double
    var walkM: Double
    var arrivalRange: TimeRange
    var status: String
}

struct JourneyQuery: Encodable {
    var origin: Point
    var destination: Point
    /// YYYY-MM-DD, local (Sydney) date.
    var date: String
    var departAt: Double
    var maxTransfers: Int?
    var maxAccessWalkM: Double?
    var maxDurationSec: Double?
    var maxDirectWalkM: Double?
    /// For the fare estimates: "adult" (the default), "child", "concession" or "gold".
    var passenger: String?
    /// v117: how many of each fare type are travelling ("adult", "child", "concession", "gold"). Absent for one person.
    var party: [String: Int]?
    var spentTodayCents: Int?
    var spentThisWeekCents: Int?
}

struct PlanResult: Decodable {
    var journeys: [Journey]
    /// One estimate per journey, in the same order. Absent from an older engine script.
    var fares: [FareEstimate]?
    var ms: Double

    private enum Key: String, CodingKey { case journeys, fares, ms }

    /// A problem with the fares must never stop the journeys showing, so `fares` is read with `try?`.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        journeys = try c.decode([Journey].self, forKey: .journeys)
        fares = try? c.decode([FareEstimate].self, forKey: .fares)
        ms = try c.decode(Double.self, forKey: .ms)
    }
}

struct PlaceHit: Decodable, Hashable, Identifiable {
    var name: String
    var lat: Double
    var lon: Double
    var modes: [String]
    var stopCount: Int
    /// v117: where the suggestion came from. The engine sends only stops, so this is not decoded.
    var kind: PlaceKind = .stop
    /// A second line under the name (the street address of a place or a contact). Not decoded.
    var detail: String? = nil
    var id: String { "\(name)@\(lat),\(lon)" }

    private enum CodingKeys: String, CodingKey { case name, lat, lon, modes, stopCount }
    var point: Point { Point(lat: lat, lon: lon, name: name) }
}

struct PlaceSearch: Encodable {
    var query: String
    var limit: Int?
}

struct BridgeInfo: Decodable {
    var interfaceVersion: Int
    var loaded: Bool
    var generatedAt: String?
    var stops: Int?
    var patterns: Int?
    var loadMs: Double?
    var walkGraph: Bool?
}

// MARK: Multi-stop (docs/multi-stop.md)

struct StopRequest: Codable, Hashable {
    var name: String?
    var lat: Double
    var lon: Double
    var dwellSec: Double?
    var notBeforeSec: Double?
    var arriveBySec: Double?
    /// "first" or "last", free order only.
    var pin: String?
}

enum MultiStopEnd: Encodable {
    case last, origin
    case place(Point)

    func encode(to encoder: Encoder) throws {
        switch self {
        case .last: var c = encoder.singleValueContainer(); try c.encode("last")
        case .origin: var c = encoder.singleValueContainer(); try c.encode("origin")
        case .place(let p): try p.encode(to: encoder)
        }
    }
}

struct MultiStopRequest: Encodable {
    var origin: Point
    var date: String
    var departAt: Double
    var stops: [StopRequest]
    /// "fixed" (default) or "free".
    var order: String?
    var end: MultiStopEnd?
    var exactUpTo: Int?
    var maxSearches: Int?
}

struct MultiStopVisit: Decodable, Hashable {
    var stopIndex: Int
    var stop: StopRequest
    var journey: Journey
    var searchDate: String
    var arriveSec: Double
    var waitSec: Double
    var dwellSec: Double
    var departSec: Double
}

struct MultiStopPlan: Decodable, Hashable {
    var order: [Int]
    var visits: [MultiStopVisit]
    var endJourney: Journey?
    var startSec: Double
    var finishSec: Double
    var durationSec: Double
}

/// One shape for every problem kind; only the fields of that kind are present.
struct MultiStopProblem: Decodable, Hashable {
    var kind: String
    var stopIndex: Int?
    var arriveBySec: Double?
    var arriveSec: Double?
    var max: Int?
}

struct MultiStopResult: Decodable {
    var ok: Bool
    /// fixed, exact or heuristic.
    var method: String
    var plan: MultiStopPlan?
    var problem: MultiStopProblem?
    var given: MultiStopPlan?
    var savedSec: Double?
    var searches: Int
    var budgetExhausted: Bool
    var ms: Double
}

// MARK: Live delays (packages/bridge/src/index.ts, BridgeLiveSummary)

/// A realtime feed to download for the latest plan. `path` is under https://api.transport.nsw.gov.au.
struct LiveFeedSpec: Decodable, Hashable {
    var id: String
    var path: String
}

struct LiveNeeds: Decodable {
    var feeds: [LiveFeedSpec]
    var tripIds: [String]
    /// The service alerts feed, listed only when the plan has a vehicle in it (v72).
    var alerts: LiveFeedSpec?
    /// When the engine last got alerts (ms since 1970), 0 if never.
    var alertsFetchedAtMs: Double?
}

/// What the engine read from the alerts feed.
struct AlertsFeedLoad: Decodable {
    var entities: Int
    var alerts: Int
    var unmatchable: Int
    var feedTimeMs: Double?
}

/// One service alert that touches a journey (packages/bridge/src/index.ts, BridgeAlert). Text is plain text, never HTML.
struct JourneyAlert: Decodable, Hashable, Identifiable {
    var id: String
    var effect: String
    /// The effect in words, for example "No service".
    var label: String
    /// "info", "warn" or "bad".
    var severity: String
    /// "trip", "route", "stop" or "mode".
    var reason: String
    var header: String
    var description: String?
    var url: String?
    var legIndexes: [Int]

    /// Only http and https links are opened (the engine already drops the rest).
    var link: URL? {
        guard let url, let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return nil }
        return parsed
    }
}

struct LiveFeedLoad: Decodable {
    var entities: Int
    var kept: Int
    var feedTimeMs: Double?
}

/// Live times and a plain-words note for one transit leg of a journey.
struct LiveLegSummary: Decodable, Hashable {
    /// Index in the journey's `legs`.
    var index: Int
    var note: String?
    var departSec: Double
    var arriveSec: Double
    var cancelled: Bool
}

struct LiveSummary: Decodable, Hashable {
    /// "none", "info", "warn" or "bad".
    var severity: String
    var note: String?
    var disruption: String?
    var arriveSec: Double
    var arriveDelaySec: Double
    /// "none", "partial" or "full".
    var coverage: String
    var legs: [LiveLegSummary]
    /// Service alerts (v72). Optional so a reply from an older engine script still decodes.
    var alerts: [JourneyAlert]?
    /// "none", "info", "warn" or "bad".
    var alertSeverity: String?
    /// One line for the journey list, such as "2 service alerts (1 with no service)".
    var alertNote: String?

    var hasLiveData: Bool { coverage != "none" }
    var alertList: [JourneyAlert] { alerts ?? [] }
    /// The alerts that touch leg `index` of the journey.
    func alerts(forLeg index: Int) -> [JourneyAlert] { alertList.filter { $0.legIndexes.contains(index) } }
}

// MARK: Following a journey (packages/bridge/src/index.ts, BridgeTrack; docs/navigation.md)

/// One position fix for a journey of the latest plan. Give `nowMs` (the device clock) or `timeSec` (a pretend clock, seconds
/// since midnight of the plan date).
struct TrackRequest: Encodable, Equatable {
    var index: Int
    var lat: Double
    var lon: Double
    var accuracyM: Double?
    var nowMs: Double?
    var timeSec: Double?
}

struct TrackRisk: Decodable, Hashable {
    /// "ok", "tight" or "missed".
    var level: String
    var slackSec: Double
    var legIndex: Int
    var text: String
}

struct TrackReplan: Decodable, Hashable {
    var reason: String
    var text: String
    var from: Point
    var readyAtSec: Double
}

struct TrackState: Decodable, Hashable {
    /// "before", "walking", "waiting", "onboard", "arrived", "off-route", or "not-now" when the clock is hours away from the
    /// journey (more than 3 hours before or 2 after).
    var stage: String
    var text: String
    var legIndex: Int?
    var etaSec: Double
    var clockSec: Double
    var risk: TrackRisk?
    var replan: TrackReplan?
    var notNow: Bool?
}

struct LiveSummaries: Decodable {
    var summaries: [LiveSummary]
    var fetchedAtMs: Double
    var alertsFetchedAtMs: Double?
}

// MARK: Walking guidance (packages/bridge/src/index.ts walkGuide* methods; docs/walking-guidance.md section 6)

struct WalkGuidable: Decodable, Hashable {
    struct Walk: Decodable, Hashable, Identifiable {
        var legIndex: Int
        var distanceM: Double
        var from: Place
        var to: Place
        var id: Int { legIndex }
    }
    var walks: [Walk]
}

struct WalkPathRequest: Encodable {
    var from: Place
    var to: Place
}

struct WalkPathReply: Decodable { var path: [Point] }
struct RidePathRequest: Encodable {
    var patternIndex: Int
    var from: Place
    var to: Place
}

struct WalkGuideStartRequest: Encodable {
    var from: Point
    var to: Point
    /// "standard", "quiet" or "cautious".
    var preset: String?
    var speedMps: Double?
    var prefs: CrossingPrefs? = CrossingPrefs.load()
}

struct WalkGuideStarted: Decodable, Hashable {
    var path: [Point]
    var totalM: Double
    var steps: Int
}

struct WalkGuideReroute: Decodable, Hashable {
    var rerouted: Bool
    var reason: String?
    var path: [Point]?
    var totalM: Double?
    var steps: Int?
}

struct WalkGuideFix: Encodable, Equatable {
    var lat: Double
    var lon: Double
    var accuracyM: Double?
    /// Seconds on any steady clock.
    var tSec: Double
}

struct WalkGuideNext: Decodable, Hashable {
    var text: String
    var distanceM: Double
    /// "early", "prepare" or "now".
    var stage: String
}

struct WalkGuidePrompt: Decodable, Hashable {
    var speech: String?
    var chime: Bool
    var haptic: Bool
    var strength: String
    var duckLevel: Double
}

/// One answer from `walkGuideStep`. Mirrors the engine's `GuideView`.
struct WalkGuideView: Decodable, Hashable {
    /// "on_route", "off_route", "poor_signal" or "arrived".
    var status: String
    var leftM: Double
    var totalM: Double
    var fraction: Double
    var next: WalkGuideNext?
    var keepGoing: String?
    var note: String?
    var prompt: WalkGuidePrompt?
    /// The one thing to say aloud now; nil means silence.
    var speech: String?
    var duck: Bool
    var offerReroute: Bool
}

struct WalkGraphLoad: Decodable, Hashable { var bytes: Int }

struct RoadGraphLoad: Decodable, Hashable { var bytes: Int }

/// A drive to plan (v168). `avoid` takes "toll", "motorway" and "unsealed", each "avoid" or "never".
struct DriveRequest: Encodable {
    struct Point: Codable, Hashable { var lat: Double; var lon: Double }
    var from: Point
    var to: Point
    var licence: String? = nil
    var avoid: [String: String]? = nil
    var trafficFactor: Double? = nil
    /// Compass course the car is on (v177), so a new route sets off that way.
    var heading: Double? = nil
    /// Set for a route planned only to compare (v182): guidance keeps following the one before.
    var alternative: Bool? = nil
    /// Closed stretches to keep off (v198).
    var closures: [[Point]]? = nil
    /// The driver's saved places (v203). `PlannerModel` fills these in.
    var avoidAreas: [DriveArea]? = nil
    var preferStreets: [String]? = nil
}

struct DriveArea: Codable, Hashable {
    var lat: Double
    var lon: Double
    var radiusMetres: Double
    /// "avoid" (only if there is no reasonable way round) or "never".
    var strength: String
}

/// `found` false comes with a `reason`; otherwise the other fields are there.
struct DriveResult: Decodable, Hashable {
    var found: Bool
    var reason: String?
    var path: [DriveRequest.Point]?
    var metres: Double?
    var seconds: Double?
    var tolledMetres: Double?
    var steps: [DriveStep]?
    /// Underground stretches (v176) as [first, last] indices into `path`.
    var tunnels: [[Int]]?
    var ms: Int?
    /// The closures left no way through, so the route ignores them (v198).
    var closuresIgnored: Bool?
    /// The road file marks the parks learners may not drive in (v198).
    var parksKnown: Bool?
}

/// Toll price of a drive (v178). `harbour` is "none", "in-reply", "added" or "unknown".
struct DriveToll: Decodable, Hashable {
    var found: Bool
    var minCents: Int?
    var maxCents: Int?
    var harbour: String?
    var unsure: Bool?
}
/// Pump prices near a place (v195), read from a NSW FuelCheck reply.
struct FuelRequest: Encodable { var at: DriveRequest.Point; var fuel: String }
struct FuelRead: Encodable { var reply: String; var fuel: String }
struct FuelReply: Decodable {
    struct Station: Decodable, Hashable, Identifiable {
        var id: String
        var name: String
        var address: String
        var centsPerLitre: Double
        var km: Double
        var updated: String
    }
    var found: Bool
    var stations: [Station]
}

struct TollRequest: Encodable { var points: [DriveRequest.Point]; var departureTime: String }
struct TollBody: Decodable { var body: String }
struct TollSide: Encodable { var minCents: Int; var maxCents: Int; var harbour: String; var unsure: Bool; var seconds: Double }
struct TollCompareRequest: Encodable { var shown: TollSide; var avoiding: TollSide }
struct TollCompareText: Decodable { var text: String }

/// The rules for a licence on one trip (v184). `disclaimer` is there for L and P plates only.
struct LicenceRequest: Encodable { var licence: String; var departMin: Int; var durationMin: Int }
struct LicenceInfo: Decodable, Hashable {
    var reminders: [String]
    var bannedAreas: [String]
    var checkedOn: String
    var disclaimer: String?
}
/// No `reply` means the route has no toll road, so nothing was sent (v182).
struct TollReply: Encodable { var reply: String?; var points: [DriveRequest.Point]; var date: String; var minutes: Int }

/// One position fix for driving guidance (v175). `tSec` is steady clock seconds.
struct DriveFix: Encodable {
    var lat: Double
    var lon: Double
    var tSec: Double
    var accuracyM: Double? = nil
    var speedMps: Double? = nil
}

/// What to show and say after a fix. `status` is "joining", "on_route", "off_route", "poor_signal" or "arrived".
struct DriveGuideView: Decodable, Hashable {
    var status: String
    var leftM: Double
    var secondsLeft: Double
    /// Index into the planned drive's steps.
    var nextStep: Int?
    var nextStepM: Double?
    /// Lanes at the next turn or lane split, left to right (v185). Absent unless near and marked on the map.
    var lanes: [DriveLane]?
    var laneText: String?
    var speech: String?
    var inTunnel: Bool
    /// On a ride, a stretch to push the bike (v196).
    var pushing: Bool? = nil
    var reroute: Bool
}

/// Live hazards on a drive (v186). `seconds` is the drive time with reported delays, and `basis` says what it rests on.
struct HazardRequest: Encodable { var files: [String]; var points: [DriveRequest.Point]; var seconds: Double; var nowMs: Double }
struct RouteHazards: Decodable, Hashable {
    struct Hazard: Decodable, Hashable, Identifiable {
        var id: Int
        var title: String
        var lat: Double
        var lon: Double
        var closed: Bool
        var hoursVary: Bool
        var delayMin: Double?
    }
    var seconds: Double
    var basis: String
    var hazards: [Hazard]
    /// Closed stretches a new route can be planned around (v198).
    var closures: [[DriveRequest.Point]]?
}

/// One position for live boat guidance (v198). No `lat` and `lon`: the engine projects the last one forward.
struct BoatGuideFix: Encodable {
    var nowMs: Double
    var cruiseKnots: Double
    var lat: Double? = nil
    var lon: Double? = nil
    var accuracyM: Double? = nil
    var speedMps: Double? = nil
    var courseDeg: Double? = nil
}

/// `status` is "on_route", "off_route", "arrived" or "lost".
struct BoatGuideView: Decodable, Hashable {
    var status: String
    var speech: String?
    var instruction: String?
    var accuracyNote: String
    var headingDeg: Double?
    var offByM: Double?
    var remainingM: Double?
    var etaMinutes: Double?
}

/// Park&Ride car parks near a destination (v187).
struct ParkingRequest: Encodable { var replies: [String]; var to: DriveRequest.Point }
struct ParkingReply: Decodable {
    struct Option: Decodable, Hashable, Identifiable {
        var id: String
        var name: String
        var lat: Double
        var lon: Double
        var walkMin: Int
        var status: String
    }
    struct Place: Decodable { var id: String; var lat: Double; var lon: Double }
    var options: [Option]
    var places: [Place]
    var unreadable: Int
}

/// A ride (v188). `walking` holds first and last indices into `path` for stretches where the bike is pushed.
struct CycleRequest: Encodable { var from: DriveRequest.Point; var to: DriveRequest.Point; var style: String; var avoidUnpaved: Bool }
struct CycleResult: Decodable, Hashable {
    var found: Bool
    var reason: String?
    var path: [DriveRequest.Point]?
    var metres: Double?
    var seconds: Double?
    var walkingMetres: Double?
    var walking: [[Int]]?
    var unpaved: [[Int]]?
    var unpavedMetres: Double?
    var unknownSurfaceMetres: Double?
    /// Hills (v192), absent when the cycling file has no heights. `profile` is pairs of metres along and height.
    var climbM: Double?
    var descentM: Double?
    var steepestPercent: Double?
    var profile: [[Double]]?
    var steps: [DriveStep]?
}

/// A boat route (v189).
/// Drive then walk (v200).
struct DriveWalkRequest: Encodable {
    struct Station: Encodable { var name: String; var lat: Double; var lon: Double }
    var from: DriveRequest.Point
    var to: DriveRequest.Point
    var licence: String?
    var avoid: [String: String]?
    var stations: [Station]
    var avoidAreas: [DriveArea]? = nil
    var preferStreets: [String]? = nil
}
struct DriveWalkResult: Decodable {
    struct Option: Decodable, Hashable {
        var name: String?
        var lat: Double
        var lon: Double
        var fee: Bool?
        var spaces: Int?
        var station: Bool?
        var driveSec: Double
        var tolledM: Double
        var walkSec: Double
        var walkM: Double
        var parkSec: Double
        var totalSec: Double
        var walkEstimated: Bool
        var drivePath: [DriveRequest.Point]
        var walkPath: [DriveRequest.Point]
    }
    var found: Bool
    var reason: String?
    var options: [Option]
}

/// Sailing on the water file (v199). `windFromDeg` is where the wind blows from, in degrees true.
struct SailRequest: Encodable {
    var from: DriveRequest.Point
    var to: DriveRequest.Point
    var windFromDeg: Double
    var windKnots: Double
    var lwlM: Double
    var draughtM: Double
    var motorKnots: Double?
}
struct SailResult: Decodable, Hashable {
    struct Leg: Decodable, Hashable { var headingDeg: Double; var metres: Double; var knots: Double }
    var found: Bool
    var reason: String?
    var path: [DriveRequest.Point]?
    var metres: Double?
    var minutes: Double?
    var turns: Int?
    var legs: [Leg]?
    var warnings: [String]?
    var motorMinutes: Double?
    var made: String
}

extension SailResult {
    /// The shape the boat guidance screen follows (v203).
    var asRoute: BoatResult {
        BoatResult(found: found, reason: reason, path: path, metres: metres, minutes: minutes, legs: nil,
                   warnings: warnings, movedStartM: nil, movedEndM: nil, litres: nil, made: made)
    }
    var averageKnots: Double {
        guard let metres, let minutes, minutes > 0, metres > 0 else { return 4 }
        return metres / 1852 / (minutes / 60)
    }
}

/// Opal against driving (v199). Amounts are cents.
struct CompareRequest: Encodable {
    var opalCents: Double
    var km: Double
    var litresPer100km: Double
    var fuelCentsPerLitre: Double
    var tollsCents: Double?
    var parkingCents: Double?
}
struct CompareResult: Decodable, Hashable {
    var headline: String
    var assumptions: [String]
}

struct BoatRequest: Encodable {
    var from: DriveRequest.Point
    var to: DriveRequest.Point
    var cruiseKnots: Double
    var draughtM: Double
    var fuelLitresPerHour: Double?
}
struct BoatResult: Decodable, Hashable {
    struct Leg: Decodable, Hashable { var bearingDeg: Double; var metres: Double }
    var found: Bool
    var reason: String?
    var path: [DriveRequest.Point]?
    var metres: Double?
    var minutes: Double?
    var legs: [Leg]?
    var warnings: [String]?
    var movedStartM: Double?
    var movedEndM: Double?
    var litres: Double?
    var made: String
}

/// One lane at a junction. `role` is "recommended", "ok", "avoid" or "blocked".
struct DriveLane: Decodable, Hashable {
    var arrows: [String]
    var role: String
}

/// One turn-by-turn instruction. `kind` and `direction` choose the arrow; `text` is ready to show or speak.
struct DriveStep: Decodable, Hashable {
    var kind: String
    var text: String
    var direction: String?
    var road: String
    var exit: Int?
    var lat: Double
    var lon: Double
    /// Driving distance from here to the next step.
    var metres: Double
}

struct WalkGuideNextWalk: Decodable, Hashable { var next: WalkGuidable.Walk? }

struct WalkGuideTestRequest: Encodable {
    /// 0 to 1 along the walk.
    var fraction: Double
    /// Metres to the left of the way of travel (negative: right).
    var offsetM: Double
    var accuracyM: Double
    var tSec: Double
}

struct WalkGuideTested: Decodable { var view: WalkGuideView }

/// What `multiStopBuild` replies: the request (decoded by `MultiStopRequest` where needed) or the list of problems.
struct MultiStopBuildReply: Decodable { var ok: Bool; var errors: [String]? }

// MARK: Personal walking pace (packages/bridge/src/index.ts pace* methods; docs/walking-prediction.md section 10)

/// The log of how far each learned walk was off (`CalibrationState` in the engine). Swift only saves and returns it.
struct PaceState: Codable, Equatable {
    var version: Int
    var logRatios: [Double]
    var modelId: String?
}

/// What the engine says about the learned pace. `state` is the log to save.
struct PaceView: Decodable, Equatable {
    var n: Int
    /// 1 with no walks; more than 1 is slower than the standard estimate.
    var factor: Double
    /// One plain sentence, the same words as the web app.
    var text: String
    var state: PaceState
}

struct PaceWatchStarted: Decodable, Equatable { var watching: Int }

struct PaceFeedRequest: Encodable, Equatable {
    var lat: Double
    var lon: Double
    var accuracyM: Double?
    var nowMs: Double
}

struct PaceWatchFed: Decodable, Equatable {
    var learned: Int
    var reasons: [String]
    /// True when the log changed and `pace.state` must be saved.
    var changed: Bool
    var pace: PaceView
}

// MARK: Saved trips (packages/bridge/src/index.ts savedTrip* methods; docs/saved-trips.md)

/// Any JSON, kept as it came. The saved list and each trip are passed back to the engine unchanged, so Swift keeps no second copy of the rules.
enum JSONValue: Codable, Hashable {
    case null, bool(Bool), number(Double), string(String), array([JSONValue]), object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }
}

/// One saved trip, ready to show. `trip` is the whole record, sent back to re-plan it.
struct SavedRow: Decodable, Hashable, Identifiable {
    var id: String
    var name: String
    /// For example "08:12 to 08:51, direct: T1".
    var line: String
    var plannedDate: String
    var origin: String
    var destination: String
    var trip: JSONValue
}

/// The answer of every saved-trip call that changes or reads the list. `state` is what to save.
struct SavedList: Decodable, Equatable {
    var state: JSONValue
    var rows: [SavedRow]
    /// Only `savedTripAdd` sets these.
    var saved: Bool?
    var reason: String?
}

struct SavedMatch: Decodable, Equatable { var index: Int? }

/// When to plan a saved trip again.
struct ReplanWhen: Encodable, Equatable {
    var kind: String
    var date: String?
    var departAt: Double?
    static let now = ReplanWhen(kind: "now")
    static let sameTime = ReplanWhen(kind: "same-time")
}

/// The query `savedTripReplan` gives back (the same shape `plan` takes).
struct SavedReplanQuery: Decodable {
    var origin: Point
    var destination: Point
    var date: String
    var departAt: Double
}

// MARK: - Vehicles and notes (M5a on the iPhone, v108)

/// The vehicle-position feeds to download for the latest plan.
struct VehicleNeeds: Decodable {
    var feeds: [LiveFeedSpec]
    var tripIds: [String]
}

/// What the engine read from one vehicle-position feed.
struct VehicleFeedLoad: Decodable {
    var entities: Int
    var kept: Int
    var feedTimeMs: Double?
}

/// A fact with where it came from: "feed", "set type" or "typed by you". Nothing is shown without its source.
struct SourcedText: Decodable, Hashable {
    var text: String
    var source: String
}

struct VehicleCar: Decodable, Hashable, Identifiable {
    var order: Int
    var label: String
    var typeName: String?
    var typeSource: String?
    var occupancy: String?
    var occupancyText: String?
    var facilities: [SourcedText]
    var id: Int { order }
}

/// What the live feed says about one vehicle, in the engine's words (packages/app-core/src/vehicleView.ts).
struct VehicleViewData: Decodable, Hashable {
    struct Fleet: Decodable, Hashable {
        var found: Bool
        var className: String?
        var matchedOn: String?
        var message: String?
    }
    struct SetNumber: Decodable, Hashable { var value: String; var source: String }
    struct Position: Decodable, Hashable { var text: String; var ageSec: Double?; var drawable: Bool }
    struct CarIds: Decodable, Hashable { var ids: [String]; var matchesConsist: Bool? }
    struct Identity: Decodable, Hashable { var label: String; var value: String; var source: String }

    var present: Bool
    var headline: String
    var fleet: Fleet
    var setNumber: SetNumber?
    var occupancyText: String?
    var airConditioning: String?
    var wheelchairText: String?
    var identity: Identity?
    var modelDetail: String?
    var noteVehicleId: String?
    var position: Position
    var consist: [VehicleCar]
    var layoutNote: String?
    var setNumberHint: String?
    var carIds: CarIds?
}

/// A place a note can attach: "carriage", "set", "vehicle", "model", "route" or "stop" (the engine's scopes).
struct NoteTarget: Decodable, Hashable, Identifiable {
    var scope: String
    var key: String
    var label: String
    var id: String { "\(scope)\u{0}\(key)" }
}

/// A note is only ever the traveller's own words.
struct Note: Decodable, Hashable, Identifiable {
    var id: String
    var scope: String
    var key: String
    var text: String
    var tags: [String]
    var rating: Int?
    var seenOn: String?
    var route: String?
    var createdAt: String
    var updatedAt: String
}

struct VehicleLegData: Decodable, Hashable, Identifiable {
    var legIndex: Int
    var tripKey: String
    var mode: String
    var routeShortName: String
    var routeId: String
    var view: VehicleViewData
    var targets: [NoteTarget]
    var notes: [Note]
    var id: Int { legIndex }
}

struct VehicleMarkerData: Decodable, Hashable, Identifiable {
    var legIndex: Int
    var lat: Double
    var lon: Double
    var bearing: Double?
    var mode: String
    var routeId: String?
    var routeShortName: String?
    var label: String
    var id: Int { legIndex }
}

/// The answer of `vehicleLegs`: one entry per vehicle leg of a journey, and the vehicles worth drawing on the map.
struct VehicleSnapshot: Decodable, Hashable {
    /// False until a vehicle feed was loaded for this plan.
    var vehiclesLoaded: Bool
    var fetchedAtMs: Double
    var serviceDate: String
    var legs: [VehicleLegData]
    var markers: [VehicleMarkerData]
}

/// The answer of every notes call. `state` is what to save.
struct NotesList: Decodable, Equatable {
    var state: JSONValue
    var notes: [Note]
}

/// The answer of `noteAdd` and `noteEdit`: `ok` is false with `error` in plain words when the note was refused, and the list is then unchanged.
struct NoteChange: Decodable, Equatable {
    var ok: Bool
    var error: String?
    var state: JSONValue
    var notes: [Note]
}

struct NotesImportResult: Decodable, Equatable {
    var state: JSONValue
    var notes: [Note]
    var added: Int
    var updated: Int
    var unchanged: Int
    var skipped: Int
    var error: String?
}

struct NotesExport: Decodable, Equatable { var json: String }

struct NoteAddRequest: Encodable {
    var state: JSONValue?
    var id: String
    var nowIso: String
    var scope: String
    var key: String
    var text: String
    var tags: [String]
    var rating: Int?
    var seenOn: String?
    var route: String?
}
