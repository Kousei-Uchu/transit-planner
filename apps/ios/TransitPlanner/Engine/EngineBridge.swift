import Foundation
import JavaScriptCore

/// Errors from the bridge. `engine` carries the bridge's own error code (not-loaded, bad-json, bad-args,
/// unknown-method, engine-error) and its plain message.
enum BridgeError: LocalizedError {
    case scriptMissing(String)
    case scriptFailed(String)
    case engine(code: String, message: String)
    case badReply(String)

    var errorDescription: String? {
        switch self {
        case .scriptMissing(let name): return "\(name) is missing from the app. Run apps/ios/scripts/prep.sh and build again."
        case .scriptFailed(let message): return "The engine script failed to start: \(message)"
        case .engine(let code, let message): return "\(message) (\(code))"
        case .badReply(let message): return "The engine gave a reply the app cannot read: \(message)"
        }
    }
}

private struct Reply<T: Decodable>: Decodable {
    struct Failure: Decodable { var code: String; var message: String }
    var ok: Bool
    var result: T?
    var error: Failure?
}

/// Runs the TypeScript engine (packages/bridge, bundled as engine-bridge.js) inside JavaScriptCore.
/// docs/ios-native-swiftui.md section 5.1. A JSContext must not be used from two threads at once, so every call
/// goes through one serial queue; the async methods never block the main thread.
final class EngineBridge: @unchecked Sendable {
    static let interfaceVersion = 1

    private let queue = DispatchQueue(label: "transit.engine.bridge", qos: .userInitiated)
    private let context: JSContext
    private let bridge: JSValue

    /// Starts the engine from the script text.
    init(script: String) throws {
        guard let context = JSContext() else { throw BridgeError.scriptFailed("JSContext could not be created") }
        final class Box { var message: String? }
        let failure = Box()
        context.exceptionHandler = { _, exception in failure.message = exception?.toString() ?? "unknown error" }
        context.evaluateScript(script)
        if let message = failure.message { throw BridgeError.scriptFailed(message) }
        guard let api = context.objectForKeyedSubscript("TransitBridge"), api.isObject,
              let bridge = api.invokeMethod("createBridge", withArguments: []), bridge.isObject else {
            throw BridgeError.scriptFailed(failure.message ?? "TransitBridge.createBridge is not there")
        }
        let version = api.objectForKeyedSubscript("interfaceVersion")?.toInt32() ?? 0
        guard version == Int32(Self.interfaceVersion) else {
            throw BridgeError.scriptFailed("engine-bridge.js speaks interface \(version); this app expects \(Self.interfaceVersion)")
        }
        self.context = context
        self.bridge = bridge
    }

    /// Starts the engine from engine-bridge.js in the given bundle.
    convenience init(bundle: Bundle = .main) throws {
        guard let url = bundle.url(forResource: "engine-bridge", withExtension: "js") else { throw BridgeError.scriptMissing("engine-bridge.js") }
        try self.init(script: try String(contentsOf: url, encoding: .utf8))
    }

    /// Hands the timetable bytes to the engine once, without a second copy inside JavaScript.
    func loadTimetable(_ data: Data) async throws -> BridgeInfo {
        try Self.decode(BridgeInfo.self, from: await invokeWithBytes("loadTimetable", data, extra: []))
    }

    /// Hands one downloaded GTFS-realtime feed (the protobuf bytes exactly as TfNSW sent them) to the engine, which keeps the
    /// updates for the trips in the latest plan. `fetchedAt` is when the bytes were downloaded.
    func loadLiveFeed(_ data: Data, fetchedAt: Date) async throws -> LiveFeedLoad {
        try Self.decode(LiveFeedLoad.self, from: await invokeWithBytes("loadLiveFeed", data, extra: [fetchedAt.timeIntervalSince1970 * 1000]))
    }

    /// Hands the downloaded service alerts feed to the engine, which keeps every alert in it (replacing the ones before) and
    /// matches them to the journeys in `liveSummaries`. Alerts are about the network, so a new plan keeps them.
    func loadAlertsFeed(_ data: Data, fetchedAt: Date) async throws -> AlertsFeedLoad {
        try Self.decode(AlertsFeedLoad.self, from: await invokeWithBytes("loadAlertsFeed", data, extra: [fetchedAt.timeIntervalSince1970 * 1000]))
    }

    /// Calls a method whose first argument is a byte array, passed to JavaScriptCore without copying.
    func invokeWithBytes(_ method: String, _ data: Data, extra: [Any]) async -> String {
        await onQueue { [context, bridge] in
            let count = data.count
            let bytes = UnsafeMutableRawPointer.allocate(byteCount: max(count, 1), alignment: 16)
            data.copyBytes(to: bytes.assumingMemoryBound(to: UInt8.self), count: count)
            var exception: JSValueRef?
            // JavaScriptCore owns `bytes` from here and frees it with the deallocator when the array is collected.
            let array = JSObjectMakeTypedArrayWithBytesNoCopy(
                context.jsGlobalContextRef, kJSTypedArrayTypeUint8Array, bytes, count,
                { pointer, _ in pointer?.deallocate() }, nil, &exception)
            guard let array, exception == nil, let value = JSValue(jsValueRef: array, in: context) else {
                return #"{"ok":false,"error":{"code":"engine-error","message":"Could not pass the bytes to JavaScript"}}"#
            }
            return bridge.invokeMethod(method, withArguments: [value] + extra)?.toString() ?? ""
        }
    }

    /// One call, typed both ways.
    func call<Args: Encodable, Result: Decodable>(_ method: String, _ args: Args, as: Result.Type = Result.self) async throws -> Result {
        let json = String(decoding: try JSONEncoder().encode(args), as: UTF8.self)
        return try Self.decode(Result.self, from: await callRaw(method, json: json))
    }

    /// One call as text in, text out. Used by the golden tests to compare replies exactly.
    func callRaw(_ method: String, json: String) async -> String {
        await onQueue { [bridge] in bridge.invokeMethod("call", withArguments: [method, json])?.toString() ?? "" }
    }

    func info() async throws -> BridgeInfo { try await call("info", [String: String]()) }
    func searchPlaces(_ query: String, limit: Int = 8) async throws -> [PlaceHit] {
        try await call("searchPlaces", PlaceSearch(query: query, limit: limit))
    }
    func plan(_ query: JourneyQuery) async throws -> PlanResult { try await call("plan", query) }
    /// "two adults and a senior" to counts (v117). Words it does not understand come back in `unknown`.
    func parseParty(_ text: String) async throws -> ParsedParty { try await call("parseParty", ["text": text]) }
    func planMultiStop(_ request: MultiStopRequest) async throws -> MultiStopResult { try await call("planMultiStop", request) }

    // Live data for the latest plan (docs/live-delays.md). The engine remembers the plan and the updates; Swift only moves bytes.
    func liveNeeds() async throws -> LiveNeeds { try await call("liveNeeds", [String: String]()) }
    func liveSummaries() async throws -> LiveSummaries { try await call("liveSummaries", [String: String]()) }
    /// Where the traveller is in journey `index` of the latest plan. Runs on the phone; the position goes nowhere else.
    func track(_ request: TrackRequest) async throws -> TrackState { try await call("track", request) }
    // Walking guidance (v93). The engine keeps the graph, the walk and the guide state; Swift moves bytes and fixes.
    /// Hands `walkgraph.bin` to the engine once. Needs no timetable, but the walk calls below do.
    func loadWalkGraph(_ data: Data) async throws -> WalkGraphLoad {
        try Self.decode(WalkGraphLoad.self, from: await invokeWithBytes("loadWalkGraph", data, extra: []))
    }
    // Driving (v168). No screen uses these yet.
    /// Hands `roadgraph.bin` to the engine once.
    func loadRoadGraph(_ data: Data) async throws -> RoadGraphLoad {
        try Self.decode(RoadGraphLoad.self, from: await invokeWithBytes("loadRoadGraph", data, extra: []))
    }
    func loadCycleGraph(_ data: Data) async throws -> RoadGraphLoad {
        try Self.decode(RoadGraphLoad.self, from: await invokeWithBytes("loadCycleGraph", data, extra: []))
    }
    func loadWaterGrid(_ data: Data) async throws -> RoadGraphLoad {
        try Self.decode(RoadGraphLoad.self, from: await invokeWithBytes("loadWaterGrid", data, extra: []))
    }
    func routeBoat(_ request: BoatRequest) async throws -> BoatResult { try await call("routeBoat", request) }
    func loadCarParks(_ data: Data) async throws -> RoadGraphLoad {
        try Self.decode(RoadGraphLoad.self, from: await invokeWithBytes("loadCarParks", data, extra: []))
    }
    func driveThenWalk(_ request: DriveWalkRequest) async throws -> DriveWalkResult { try await call("driveThenWalk", request) }
    func loadRoadTiles(_ data: Data) async throws -> RoadGraphLoad {
        try Self.decode(RoadGraphLoad.self, from: await invokeWithBytes("loadRoadTiles", data, extra: []))
    }
    func roadTiles(_ request: RoadTilesRequest) async throws -> RoadTilesPlan { try await call("roadTiles", request) }
    func routeSail(_ request: SailRequest) async throws -> SailResult { try await call("routeSail", request) }
    func compareDrive(_ request: CompareRequest) async throws -> CompareResult { try await call("compareDrive", request) }
    func routeCycle(_ request: CycleRequest) async throws -> CycleResult { try await call("routeCycle", request) }
    func routeDrive(_ request: DriveRequest) async throws -> DriveResult { try await call("routeDrive", request) }
    func tollRequest(_ request: TollRequest) async throws -> TollBody { try await call("tollRequest", request) }
    func tollRead(_ reply: TollReply) async throws -> DriveToll { try await call("tollRead", reply) }
    func hazardsRead(_ request: HazardRequest) async throws -> RouteHazards { try await call("hazardsRead", request) }
    func parkingRead(_ request: ParkingRequest) async throws -> ParkingReply { try await call("parkingRead", request) }
    func licenceInfo(_ request: LicenceRequest) async throws -> LicenceInfo { try await call("licenceInfo", request) }
    func fuelRequest(_ request: FuelRequest) async throws -> TollBody { try await call("fuelRequest", request) }
    func fuelRead(_ request: FuelRead) async throws -> FuelReply { try await call("fuelRead", request) }
    func tollCompare(_ request: TollCompareRequest) async throws -> TollCompareText { try await call("tollCompare", request) }
    // Driving guidance (v175). Follows the last drive planned. No screen uses these yet.
    func driveGuideStart() async throws { let _: [String: Bool] = try await call("driveGuideStart", [String: String]()) }
    func cycleGuideStart() async throws { let _: [String: Bool] = try await call("driveGuideStart", ["mode": "cycle"]) }
    func driveGuideStep(_ fix: DriveFix) async throws -> DriveGuideView { try await call("driveGuideStep", fix) }
    func driveGuideStop() async throws { let _: [String: Bool] = try await call("driveGuideStop", [String: String]()) }
    func boatGuideStart(path: [DriveRequest.Point]) async throws { let _: [String: Bool] = try await call("boatGuideStart", ["path": path]) }
    func boatGuideStep(_ fix: BoatGuideFix) async throws -> BoatGuideView { try await call("boatGuideStep", fix) }
    func boatGuideStop() async throws { let _: [String: Bool] = try await call("boatGuideStop", [String: String]()) }
    /// Hands `timetable.shapes.json` to the engine (v136), so the data browser maps can draw the real path.
    func loadShapes(_ data: Data) async throws -> ShapesLoad {
        try Self.decode(ShapesLoad.self, from: await invokeWithBytes("loadShapes", data, extra: []))
    }
    func walkGuidable(index: Int) async throws -> WalkGuidable { try await call("walkGuidable", ["index": index]) }
    /// The footpath to draw for one walk; empty means draw a straight line.
    func walkPath(from: Place, to: Place) async throws -> [Point] {
        let r: WalkPathReply = try await call("walkPath", WalkPathRequest(from: from, to: to))
        return r.path
    }
    /// The route shape to draw for one ride (v137); empty means join its stops.
    func ridePath(patternIndex: Int, from: Place, to: Place) async throws -> [Point] {
        let r: WalkPathReply = try await call("ridePath", RidePathRequest(patternIndex: patternIndex, from: from, to: to))
        return r.path
    }
    func crossingDefaults() async throws -> CrossingDefaults { try await call("crossingDefaults", [String: String]()) }
    func walkGuideStart(_ request: WalkGuideStartRequest) async throws -> WalkGuideStarted { try await call("walkGuideStart", request) }
    func walkGuideStep(_ fix: WalkGuideFix) async throws -> WalkGuideView { try await call("walkGuideStep", fix) }
    func walkGuideReroute(lat: Double, lon: Double) async throws -> WalkGuideReroute { try await call("walkGuideReroute", ["lat": lat, "lon": lon]) }
    func walkGuideNext(index: Int, afterLegIndex: Int) async throws -> WalkGuidable.Walk? {
        let r: WalkGuideNextWalk = try await call("walkGuideNext", ["index": index, "afterLegIndex": afterLegIndex])
        return r.next
    }
    /// A made-up position along the walk, for desk testing only.
    func walkGuideTestStep(_ request: WalkGuideTestRequest) async throws -> WalkGuideView {
        let r: WalkGuideTested = try await call("walkGuideTestStep", request)
        return r.view
    }
    func walkGuideStop() async throws { let _: [String: Bool] = try await call("walkGuideStop", [String: String]()) }

    // Personal walking pace (M7, v97). The engine does the maths; Swift keeps the log in a file (PaceStore) and the switch in UserDefaults.
    func paceLoad(_ state: PaceState?) async throws -> PaceView {
        struct Args: Encodable { var state: PaceState? }
        return try await call("paceLoad", Args(state: state))
    }
    func paceReset() async throws -> PaceView { try await call("paceReset", [String: String]()) }
    func paceWatchStart(index: Int, learn: Bool) async throws -> PaceWatchStarted {
        struct Args: Encodable { var index: Int; var learn: Bool }
        return try await call("paceWatchStart", Args(index: index, learn: learn))
    }
    /// One REAL position fix. Never send a pretend position.
    func paceWatchFeed(_ request: PaceFeedRequest) async throws -> PaceWatchFed { try await call("paceWatchFeed", request) }
    func paceWatchStop() async throws { let _: [String: Bool] = try await call("paceWatchStop", [String: String]()) }

    // Saved trips (M15, v99). Swift keeps the list in a file (SavedTripsStore) and passes it in; the engine does every rule.
    func savedTripsView(_ value: JSONValue?) async throws -> SavedList {
        struct Args: Encodable { var value: JSONValue? }
        return try await call("savedTripsView", Args(value: value))
    }
    func savedTripAdd(state: JSONValue, id: String, index: Int, origin: Point, destination: Point, plannedDate: String, plannedDepartAt: Double, passenger: String?, nowMs: Double) async throws -> SavedList {
        struct Args: Encodable { var state: JSONValue; var id: String; var index: Int; var origin: Point; var destination: Point; var plannedDate: String; var plannedDepartAt: Double; var passenger: String?; var nowMs: Double }
        return try await call("savedTripAdd", Args(state: state, id: id, index: index, origin: origin, destination: destination, plannedDate: plannedDate, plannedDepartAt: plannedDepartAt, passenger: passenger, nowMs: nowMs))
    }
    func savedTripRename(state: JSONValue, id: String, name: String) async throws -> SavedList {
        struct Args: Encodable { var state: JSONValue; var id: String; var name: String }
        return try await call("savedTripRename", Args(state: state, id: id, name: name))
    }
    func savedTripRemove(state: JSONValue, id: String) async throws -> SavedList {
        struct Args: Encodable { var state: JSONValue; var id: String }
        return try await call("savedTripRemove", Args(state: state, id: id))
    }
    func savedTripReplan(trip: JSONValue, when: ReplanWhen, nowMs: Double) async throws -> SavedReplanQuery {
        struct Args: Encodable { var trip: JSONValue; var when: ReplanWhen; var nowMs: Double }
        return try await call("savedTripReplan", Args(trip: trip, when: when, nowMs: nowMs))
    }
    func savedTripMatch(trip: JSONValue) async throws -> SavedMatch { try await call("savedTripMatch", ["trip": trip]) }

    // Browsing every live vehicle and searching notes (v125).
    func vehiclesBrowseStart() async throws -> BrowseFeeds { try await call("vehiclesBrowseStart", [String: String]()) }
    func loadBrowseVehicleFeed(_ data: Data) async throws {
        _ = try Self.decode(VehicleFeedLoad.self, from: await invokeWithBytes("loadBrowseVehicleFeed", data, extra: []))
    }
    func vehiclesBrowse(q: String, nowMs: Double, state: JSONValue?) async throws -> BrowseResult {
        struct Args: Encodable { var q: String; var nowMs: Double; var state: JSONValue? }
        return try await call("vehiclesBrowse", Args(q: q, nowMs: nowMs, state: state))
    }

    // Vehicles and notes (M5a, v108). The engine keeps the vehicles for the latest plan and every note rule; Swift moves bytes and keeps the notes file.
    func vehicleNeeds() async throws -> VehicleNeeds { try await call("vehicleNeeds", [String: String]()) }
    /// Hands one downloaded vehicle-position feed (the protobuf bytes exactly as TfNSW sent them) to the engine.
    func loadVehicleFeed(_ data: Data, fetchedAt: Date) async throws -> VehicleFeedLoad {
        try Self.decode(VehicleFeedLoad.self, from: await invokeWithBytes("loadVehicleFeed", data, extra: [fetchedAt.timeIntervalSince1970 * 1000]))
    }
    func vehicleLegs(index: Int, nowMs: Double, typed: [String: String], state: JSONValue?) async throws -> VehicleSnapshot {
        struct Args: Encodable { var index: Int; var nowMs: Double; var typed: [String: String]; var state: JSONValue? }
        return try await call("vehicleLegs", Args(index: index, nowMs: nowMs, typed: typed, state: state))
    }
    func notesView(_ value: JSONValue?) async throws -> NotesList {
        struct Args: Encodable { var value: JSONValue? }
        return try await call("notesView", Args(value: value))
    }
    func noteAdd(_ request: NoteAddRequest) async throws -> NoteChange { try await call("noteAdd", request) }
    /// `rating: .some(nil)` clears the rating; `nil` leaves it as it is.
    func noteEdit(state: JSONValue?, id: String, nowIso: String, text: String?, tags: [String]?, rating: Int??) async throws -> NoteChange {
        struct Args: Encodable {
            var state: JSONValue?; var id: String; var nowIso: String; var text: String?; var tags: [String]?; var rating: Int??
            enum CodingKeys: String, CodingKey { case state, id, nowIso, text, tags, rating }
            func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: CodingKeys.self)
                try c.encodeIfPresent(state, forKey: .state)
                try c.encode(id, forKey: .id)
                try c.encode(nowIso, forKey: .nowIso)
                try c.encodeIfPresent(text, forKey: .text)
                try c.encodeIfPresent(tags, forKey: .tags)
                if let rating { if let value = rating { try c.encode(value, forKey: .rating) } else { try c.encodeNil(forKey: .rating) } }
            }
        }
        return try await call("noteEdit", Args(state: state, id: id, nowIso: nowIso, text: text, tags: tags, rating: rating))
    }
    func noteRemove(state: JSONValue?, id: String) async throws -> NotesList {
        struct Args: Encodable { var state: JSONValue?; var id: String }
        return try await call("noteRemove", Args(state: state, id: id))
    }
    func notesExport(state: JSONValue?, nowIso: String) async throws -> NotesExport {
        struct Args: Encodable { var state: JSONValue?; var nowIso: String }
        return try await call("notesExport", Args(state: state, nowIso: nowIso))
    }
    func notesImport(state: JSONValue?, json: String) async throws -> NotesImportResult {
        struct Args: Encodable { var state: JSONValue?; var json: String }
        return try await call("notesImport", Args(state: state, json: json))
    }

    func liveClear() async throws { let _: [String: String] = try await call("liveClear", [String: String]()) }

    private func onQueue<T>(_ work: @escaping () -> T) async -> T {
        await withCheckedContinuation { continuation in queue.async { continuation.resume(returning: work()) } }
    }

    static func decode<T: Decodable>(_ type: T.Type, from reply: String) throws -> T {
        let parsed: Reply<T>
        do { parsed = try JSONDecoder().decode(Reply<T>.self, from: Data(reply.utf8)) } catch { throw BridgeError.badReply(String(describing: error)) }
        if parsed.ok, let result = parsed.result { return result }
        if let failure = parsed.error { throw BridgeError.engine(code: failure.code, message: failure.message) }
        throw BridgeError.badReply("ok was \(parsed.ok) with no result")
    }
}
