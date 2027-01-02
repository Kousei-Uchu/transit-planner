import CoreLocation
import Foundation

/// State for the planner screen. Loads the bundled timetable once, then plans on request.
/// Timings are shown on screen so they can be read off the iPhone 11 (Q31, and the port decision, section 6.3).
@MainActor
final class PlannerModel: ObservableObject {
    enum Status: Equatable { case loading, ready, failed(String) }

    @Published var status: Status = .loading
    @Published var timings = ""
    @Published var from: PlaceHit?
    @Published var to: PlaceHit?
    @Published var when = Date()
    @Published var journeys: [Journey] = []
    /// One per journey, same order. Empty when the engine sent none.
    @Published var fares: [FareEstimate] = []
    /// Who is travelling (v117): how many of each fare type. Remembered between launches. One adult to begin with, or the single
    /// fare type chosen before v117.
    @Published var party: [String: Int] = PlannerModel.loadParty() {
        didSet { PlannerModel.saveParty(party) }
    }
    /// The first fare type present. Used where one type is needed (a saved trip, the "for one person" estimate).
    var passenger: PassengerType { PassengerType.allCases.first { (party[$0.rawValue] ?? 0) > 0 } ?? .adult }
    var partySize: Int { party.values.reduce(0, +) }
    /// Sent with a plan only when more than one person is travelling.
    var partyForQuery: [String: Int]? { partySize > 1 ? party.filter { $0.value > 0 } : nil }
    /// "1 adult", or "2 adults, 1 senior or pensioner".
    var partySummary: String {
        let parts = PassengerType.allCases.compactMap { type -> String? in
            let n = party[type.rawValue] ?? 0
            return n > 0 ? "\(n) \(n == 1 ? type.singular : type.plural)" : nil
        }
        return parts.isEmpty ? "1 adult" : parts.joined(separator: ", ")
    }

    nonisolated private static func loadParty() -> [String: Int] {
        let d = UserDefaults.standard
        if let data = d.data(forKey: "party"), let saved = try? JSONDecoder().decode([String: Int].self, from: data), saved.values.reduce(0, +) > 0 { return saved }
        return [d.string(forKey: "passenger") ?? "adult": 1]
    }
    private static func saveParty(_ party: [String: Int]) {
        if let data = try? JSONEncoder().encode(party) { UserDefaults.standard.set(data, forKey: "party") }
    }

    /// Reads "two adults and a senior" and puts it in `party`. Returns a sentence to show when something was not understood, nil when done.
    func readParty(_ text: String) async -> String? {
        guard let engine else { return "The engine is not ready yet." }
        do {
            let parsed = try await engine.parseParty(text)
            if !parsed.unknown.isEmpty { return "Not understood: \(parsed.unknown.joined(separator: ", ")). Try for example \"two adults, one senior and one youth\"." }
            guard parsed.party.values.reduce(0, +) > 0 else { return "No one to count in that. Try for example \"two adults and one youth\"." }
            party = parsed.party
            if !parsed.notCounted.isEmpty { return "Counted everyone except \(parsed.notCounted.joined(separator: ", ")): babies and toddlers are not priced." }
            return nil
        } catch {
            return error.localizedDescription
        }
    }
    @Published var planning = false
    /// The journey being followed, if any (M18). It outlives the navigation screen; `endNavigation` stops it.
    @Published var session: NavigationSession?
    /// Whether the full-screen navigation view is showing.
    @Published var showNavigation = false
    @Published var message: String?
    /// One destination (the original screen) or several stops (docs/multi-stop.md).
    @Published var tripMode: TripMode = .single

    enum TripMode: Hashable { case single, several }

    /// Where live data stands for the journeys on screen.
    enum LiveState: Equatable {
        case off
        case loading
        /// `problem` is set when some feeds could not be fetched but others were.
        case updated(Date, problem: String?)
        case failed(String)
    }

    /// One per journey, same order. Empty until a refresh has worked.
    @Published var live: [LiveSummary] = []
    @Published var liveState: LiveState = .off
    @Published private(set) var hasKey = KeyStore.load() != nil
    /// Changes with every plan, so a slow refresh for an old plan can tell it is out of date.
    @Published private(set) var planGeneration = 0

    /// Form and results for the "Several stops" mode. Plans through `runMultiStop`.
    private(set) lazy var multi = MultiStopModel(run: { [unowned self] request in try await self.runMultiStop(request) })

    /// True once walkgraph.bin was found in the app and the engine accepted it (v93).
    @Published private(set) var walkGraphLoaded = false

    /// The learned walking pace (M7). Nil until the engine has loaded the saved log.
    @Published private(set) var pace: PaceView?
    /// Whether walks are timed and learned from while a journey is followed. Off until the person turns it on.
    @Published var learnWalks: Bool = PaceStore.learnEnabled {
        didSet { PaceStore.learnEnabled = learnWalks }
    }
    /// A plain note about the pace log, such as a failed save. Cleared by the next good save.
    @Published private(set) var paceNote: String?

    /// The saved trips (M15), as the engine shows them, and the list to save. Nil state until the engine has read the file.
    @Published private(set) var savedRows: [SavedRow] = []
    private var savedState: JSONValue?
    /// After opening a saved trip: whether its own route is among the new journeys. Cleared by the next plan from the form.
    @Published var savedNote: String?
    @Published private(set) var savedProblem: String?

    /// The traveller's vehicle notes (M5a on the iPhone, v108), as the engine returns them, and the list to save.
    @Published private(set) var notes: [Note] = []
    private var notesState: JSONValue?
    @Published private(set) var notesProblem: String?
    /// Set numbers the traveller typed for a trip (by realtime trip id). Kept for this run of the app only, as on the web.
    @Published var typedSets: [String: String] = [:]

    private var engine: EngineBridge?
    /// The engine, for the timetable data browser (M1, v133). Nil until the timetable is loaded.
    var dataEngine: EngineBridge? { engine }
    private var shapesLoad: Task<Void, Never>?

    /// Loads the bundled route shapes the first time a map needs them (not at start: the file may be large). Without
    /// the file, maps join the stops with straight lines.
    func loadShapesIfNeeded() async {
        if shapesLoad == nil, let engine {
            shapesLoad = Task {
                guard let url = Bundle.main.url(forResource: "timetable.shapes", withExtension: "json"),
                      let data = try? Data(contentsOf: url, options: .mappedIfSafe) else { return }
                _ = try? await engine.loadShapes(data)
            }
        }
        await shapesLoad?.value
    }
    /// The latest single-destination query, so following a journey can plan again to the same place.
    private(set) var lastQuery: JourneyQuery?

    func start() async {
        guard engine == nil else { return }
        do {
            let t0 = Date()
            let bridge = try EngineBridge()
            guard let url = Bundle.main.url(forResource: "timetable", withExtension: "bin") else {
                throw BridgeError.scriptMissing("timetable.bin")
            }
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            let t1 = Date()
            let info = try await bridge.loadTimetable(data)
            let t2 = Date()
            engine = bridge
            // The saved walking pace is used for every plan from here on (the engine rebuilds itself with it).
            pace = try? await bridge.paceLoad(PaceStore.load())
            if let list = try? await bridge.savedTripsView(SavedTripsStore.load()) { applySaved(list, save: false) }
            if let list = try? await bridge.notesView(NotesStore.load()) { applyNotes(list, save: false) }
            // The walking graph is optional: without walkgraph.bin the app plans as before and has no walking directions.
            if let graphURL = Bundle.main.url(forResource: "walkgraph", withExtension: "bin"),
               let graph = try? Data(contentsOf: graphURL, options: .mappedIfSafe),
               (try? await bridge.loadWalkGraph(graph)) != nil {
                walkGraphLoaded = true
            }
            status = .ready
            timings = "Start \(ms(t0, t1)) ms, load \(ms(t1, t2)) ms (engine \(Int(info.loadMs ?? 0)) ms). " +
                "\(info.stops ?? 0) stops, timetable built \(info.generatedAt ?? "?"). Data: Transport for NSW, CC BY."
        } catch {
            status = .failed(error.localizedDescription)
        }
    }

    /// Starts following journey `index` of the latest plan and opens the navigation view. If that journey is already being followed,
    /// the view just opens again. Only one session at a time: starting another ends the first.
    func startNavigation(index: Int) {
        if isNavigating(index: index) { showNavigation = true; return }
        session?.end()
        let next = NavigationSession(model: self, index: index, generation: planGeneration)
        session = next
        next.start()
        showNavigation = true
    }

    func isNavigating(index: Int) -> Bool {
        guard let session else { return false }
        return session.index == index && session.generation == planGeneration
    }

    func endNavigation() {
        session?.end()
        session = nil
        showNavigation = false
    }

    private var roadGraphLoaded = false
    private var cycleGraphLoaded = false
    private var waterGridLoaded = false
    private var carParksLoaded = false
    /// Set when another screen planned a drive that guidance would now follow, so the driving screen plans its own again.
    var driveReplaced = false
    /// The squares of downloaded road data in use, empty when the built-in file is.
    private var downloadedTiles: Set<String> = []

    /// Plans a boat route (v189). The water file is read on first use.
    func planBoat(_ request: BoatRequest) async throws -> BoatResult {
        try await waterEngine().routeBoat(request)
    }

    /// Plans a sailing route (v199) on the same water file.
    func planSail(_ request: SailRequest) async throws -> SailResult {
        try await waterEngine().routeSail(request)
    }

    /// Opal against driving (v199).
    func compareDrive(_ request: CompareRequest) async throws -> CompareResult {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.compareDrive(request)
    }

    private func waterEngine() async throws -> EngineBridge {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        if !waterGridLoaded {
            guard let url = Bundle.main.url(forResource: "watergrid", withExtension: "bin") else {
                throw BridgeError.scriptMissing("watergrid.bin")
            }
            _ = try await engine.loadWaterGrid(Data(contentsOf: url, options: .mappedIfSafe))
            waterGridLoaded = true
        }
        return engine
    }

    /// Live boat guidance (v198) on a route from `planBoat`.
    func boatGuideStart(path: [DriveRequest.Point]) async throws {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        try await engine.boatGuideStart(path: path)
    }

    func boatGuideStep(_ fix: BoatGuideFix) async throws -> BoatGuideView {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.boatGuideStep(fix)
    }

    func boatGuideStop() async { try? await engine?.boatGuideStop() }

    /// Plans a ride (v188). Its road file is separate and also read on first use.
    func planCycle(_ request: CycleRequest) async throws -> CycleResult {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        if !cycleGraphLoaded {
            guard let url = Bundle.main.url(forResource: "cyclegraph", withExtension: "bin") else {
                throw BridgeError.scriptMissing("cyclegraph.bin")
            }
            _ = try await engine.loadCycleGraph(Data(contentsOf: url, options: .mappedIfSafe))
            cycleGraphLoaded = true
        }
        return try await engine.routeCycle(request)
    }

    /// Plans a drive (v173). The road graph is large, so it is read the first time a drive is asked for, not at launch.
    /// Drive then walk (v200). The road graph is read by `planDrive`, so a first plan has already loaded it.
    func driveThenWalk(_ request: DriveWalkRequest) async throws -> DriveWalkResult {
        let engine = try await roadEngine()
        // Optional: without carparks.json only station car parks are offered.
        if !carParksLoaded, let url = Bundle.main.url(forResource: "carparks", withExtension: "json") {
            _ = try await engine.loadCarParks(Data(contentsOf: url))
            carParksLoaded = true
        }
        var request = request
        let saved = DrivePlaces.load()
        if !saved.areas.isEmpty { request.avoidAreas = saved.areas }
        if !saved.streets.isEmpty { request.preferStreets = saved.streets }
        return try await engine.driveThenWalk(request)
    }

    func planDrive(_ request: DriveRequest) async throws -> DriveResult {
        var request = request
        let saved = DrivePlaces.load()
        if !saved.areas.isEmpty { request.avoidAreas = saved.areas }
        if !saved.streets.isEmpty { request.preferStreets = saved.streets }
        // Downloaded roads stay in use while both ends are on them, so rerouting works; otherwise the built-in ones return.
        if !downloadedTiles.isEmpty, !(covers(request.from) && covers(request.to)) {
            downloadedTiles = []
            roadGraphLoaded = false
        }
        return try await roadEngine().routeDrive(request)
    }

    /// Fetches and builds the roads for a drive the built-in file does not reach (v213).
    func downloadRoads(from: DriveRequest.Point, to: DriveRequest.Point, progress: @escaping (Int, Int) -> Void) async throws {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        let plan = try await engine.roadTiles(RoadTilesRequest(from: from, to: to))
        guard plan.found, let tiles = plan.tiles else { throw RoadDownload.Failed(errorDescription: "That is too far to download. About 300 km is the most.") }
        let data = try await RoadDownload.fetch(tiles, progress: progress)
        _ = try await engine.loadRoadTiles(data)
        roadGraphLoaded = true
        downloadedTiles = Set(tiles.map { $0.key.split(separator: "_").prefix(2).joined(separator: "_") })
    }

    private func covers(_ p: DriveRequest.Point) -> Bool {
        downloadedTiles.contains("\(Int((p.lat * 10).rounded(.down)))_\(Int((p.lon * 10).rounded(.down)))")
    }

    private func roadEngine() async throws -> EngineBridge {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        if !roadGraphLoaded {
            guard let url = Bundle.main.url(forResource: "roadgraph", withExtension: "bin") else {
                throw BridgeError.scriptMissing("roadgraph.bin")
            }
            _ = try await engine.loadRoadGraph(Data(contentsOf: url, options: .mappedIfSafe))
            roadGraphLoaded = true
        }
        return engine
    }

    // Driving guidance (v176): follows the last drive planned.
    func driveGuideStart() async throws {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        try await engine.driveGuideStart()
    }
    func cycleGuideStart() async throws {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        try await engine.cycleGuideStart()
    }
    func driveGuideStep(_ fix: DriveFix) async throws -> DriveGuideView {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.driveGuideStep(fix)
    }
    /// Asks TfNSW what a drive's tolls cost if it left now.
    /// With `tolled` false the route has no toll road: it is priced here and not sent.
    func tollPrice(path: [DriveRequest.Point], tolled: Bool = true) async throws -> DriveToll {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        let now = Date()
        var reply: String?
        if tolled {
            guard let key = KeyStore.load() else { throw LiveError.noKey }
            let body = try await engine.tollRequest(TollRequest(points: path, departureTime: ISO8601DateFormatter().string(from: now))).body
            reply = try await LiveClient().tollMatch(body: body, key: key)
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Australia/Sydney")!
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: now)
        let date = String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
        return try await engine.tollRead(TollReply(reply: reply, points: path, date: date, minutes: c.hour! * 60 + c.minute!))
    }

    /// The licence rules for a drive of `seconds` leaving now, Sydney time.
    func licenceInfo(_ licence: String, seconds: Double) async throws -> LicenceInfo {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Australia/Sydney")!
        let c = calendar.dateComponents([.hour, .minute], from: Date())
        return try await engine.licenceInfo(LicenceRequest(licence: licence, departMin: c.hour! * 60 + c.minute!, durationMin: Int((seconds / 60).rounded(.up))))
    }

    /// Downloads the open incidents and roadworks for all of NSW, so nothing about the drive is sent, and keeps those on it.
    func hazards(path: [DriveRequest.Point], seconds: Double) async throws -> RouteHazards {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        guard let key = KeyStore.load() else { throw LiveError.noKey }
        var files: [String] = []
        for layer in ["incident", "roadwork"] {
            let data = try await LiveClient().fetch(path: "/v1/live/hazards/\(layer)/open", key: key, accept: "application/json")
            files.append(String(decoding: data, as: UTF8.self))
        }
        return try await engine.hazardsRead(HazardRequest(files: files, points: path, seconds: seconds, nowMs: Date().timeIntervalSince1970 * 1000))
    }

    /// Park&Ride car parks within 1.5 km of a place, with what could not be read. The feed gives a car park's position only
    /// with its own reply, so positions are remembered and later searches ask only about the near ones.
    func parking(near to: DriveRequest.Point) async throws -> (options: [ParkingReply.Option], missed: Int) {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        guard let key = KeyStore.load() else { throw LiveError.noKey }
        let client = LiveClient()
        let list = try await client.fetch(path: "/v1/carpark", key: key, accept: "application/json")
        let ids = try JSONDecoder().decode([String: String].self, from: list).keys.sorted()
        // An empty entry is a car park the service no longer has.
        var known = UserDefaults.standard.dictionary(forKey: "carParkPlaces") as? [String: [Double]] ?? [:]
        let here = CLLocation(latitude: to.lat, longitude: to.lon)
        let wanted = ids.filter { id in
            guard let at = known[id] else { return true }
            return at.count == 2 && here.distance(from: CLLocation(latitude: at[0], longitude: at[1])) <= 1600
        }
        var replies: [String] = []
        var missed = 0
        for id in wanted {
            try await Task.sleep(for: .milliseconds(250)) // the service limits how fast it is asked
            do {
                let data = try await client.fetch(path: "/v1/carpark?facility=\(id)", key: key, accept: "application/json")
                replies.append(String(decoding: data, as: UTF8.self))
            } catch LiveError.http(404) {
                known[id] = []
            } catch LiveError.rejected {
                throw LiveError.rejected
            } catch {
                missed += 1
            }
        }
        let read = try await engine.parkingRead(ParkingRequest(replies: replies, to: to))
        for place in read.places { known[place.id] = [place.lat, place.lon] }
        UserDefaults.standard.set(known, forKey: "carParkPlaces")
        return (read.options, missed + read.unreadable)
    }

    /// Asks NSW FuelCheck for prices near a place. Sends that place to the NSW Government, so only when asked.
    func fuelPrices(near at: DriveRequest.Point, fuel: String) async throws -> [FuelReply.Station] {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        guard let keys = FuelKeyStore.load() else { throw FuelError.noKey }
        let body = try await engine.fuelRequest(FuelRequest(at: at, fuel: fuel)).body
        let reply = try await FuelClient().nearby(body: body, keys: keys)
        let read = try await engine.fuelRead(FuelRead(reply: reply, fuel: fuel))
        guard read.found else { throw FuelError.unreadable }
        return read.stations
    }

    func tollCompare(_ request: TollCompareRequest) async throws -> String {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.tollCompare(request).text
    }

    func driveGuideStop() async { try? await engine?.driveGuideStop() }

    func search(_ text: String) async -> [PlaceHit] {
        guard let engine, text.count >= 2 else { return [] }
        return (try? await engine.searchPlaces(text)) ?? []
    }

    /// Addresses, places and contacts for what was typed (v117), without the stops, which `search` gives at once.
    /// A hit that repeats a stop's name is dropped.
    func searchBeyondStops(_ text: String, stops: [PlaceHit]) async -> [PlaceHit] {
        async let contacts = PlaceLookup.contacts(text)
        async let apple = PlaceLookup.apple(text)
        let names = Set(stops.map { $0.name.lowercased() })
        let people = await contacts
        let found = await apple
        return (people + found).filter { !names.contains($0.name.lowercased()) }
    }

    /// Swaps From and To (the button between the fields). Any earlier several-stops result is cleared by the view's own change handler.
    func swapPlaces() {
        let hold = from
        from = to
        to = hold
    }

    func plan() async {
        guard let from, let to else { return }
        let (date, sec) = Format.engineTime(when)
        savedNote = nil
        await run(JourneyQuery(origin: from.point, destination: to.point, date: date, departAt: sec, passenger: passenger.rawValue, party: partyForQuery))
    }

    /// Plans a query and shows the journeys. Used by the Plan button and by saved trips.
    func run(_ query: JourneyQuery) async {
        guard let engine else { return }
        planning = true
        defer { planning = false }
        do {
            let t0 = Date()
            let result = try await engine.plan(query)
            lastQuery = query
            journeys = result.journeys
            fares = result.fares ?? []
            planGeneration += 1
            live = []
            liveState = .off
            message = result.journeys.isEmpty ? "No journey found in the next 4 hours." : nil
            timings = "Search \(Int(result.ms)) ms in the engine, \(ms(t0, Date())) ms in total."
            planning = false
            await refreshLive()
        } catch {
            journeys = []
            fares = []
            message = error.localizedDescription
        }
    }

    /// Where the traveller is in journey `index` of the latest plan ("Follow this journey").
    func track(_ request: TrackRequest) async throws -> TrackState {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.track(request)
    }

    // Walking guidance (v93). The engine holds the guide; these only pass calls through.
    func walkGuidable(index: Int) async -> [WalkGuidable.Walk] {
        guard let engine, walkGraphLoaded else { return [] }
        return (try? await engine.walkGuidable(index: index).walks) ?? []
    }
    /// What to draw for each leg, by leg index: the footpath of a walk, the route shape of a ride. A leg that is missing
    /// is drawn straight (a walk) or stop to stop (a ride).
    func legPaths(for journey: Journey) async -> [Int: [Point]] {
        guard let engine else { return [:] }
        await loadShapesIfNeeded()
        var paths: [Int: [Point]] = [:]
        for (index, leg) in journey.legs.enumerated() {
            let path: [Point]?
            switch leg {
            case .walk(let w): path = walkGraphLoaded ? try? await engine.walkPath(from: w.from, to: w.to) : nil
            case .transit(let t): path = try? await engine.ridePath(patternIndex: t.patternIndex, from: t.from, to: t.to)
            }
            if let path, path.count > 1 { paths[index] = path }
        }
        return paths
    }

    func walkGuideStart(_ request: WalkGuideStartRequest) async throws -> WalkGuideStarted {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        session?.forgetGuide() // the engine holds one guide, and this call replaces it
        return try await engine.walkGuideStart(request)
    }
    /// The navigation session's own start: unlike `walkGuideStart` it does not tell the session to forget its guide.
    func startSessionGuide(_ request: WalkGuideStartRequest) async throws -> WalkGuideStarted {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.walkGuideStart(request)
    }
    func walkGuideStep(_ fix: WalkGuideFix) async throws -> WalkGuideView {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.walkGuideStep(fix)
    }
    func walkGuideReroute(lat: Double, lon: Double) async throws -> WalkGuideReroute {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.walkGuideReroute(lat: lat, lon: lon)
    }
    func walkGuideNext(index: Int, afterLegIndex: Int) async -> WalkGuidable.Walk? {
        guard let engine else { return nil }
        return (try? await engine.walkGuideNext(index: index, afterLegIndex: afterLegIndex)) ?? nil
    }
    func walkGuideTestStep(_ request: WalkGuideTestRequest) async throws -> WalkGuideView {
        guard let engine else { throw BridgeError.scriptMissing("engine-bridge.js") }
        return try await engine.walkGuideTestStep(request)
    }
    func walkGuideStop() async { try? await engine?.walkGuideStop() }

    // Saved trips (M15, v99).
    // MARK: Vehicles and notes (M5a, v108)

    /// What `refreshVehicles` found: the snapshot (nil when the engine could not answer) and a plain sentence when some feed failed.
    struct VehicleLoad: Equatable {
        var snapshot: VehicleSnapshot?
        var problem: String?
    }

    /// Downloads the vehicle-position feeds for the latest plan (only when the person has a key), then asks the engine what each vehicle
    /// leg of journey `index` looks like. With no key the engine still answers, so notes work and the screen says live vehicle data is off.
    func refreshVehicles(index: Int) async -> VehicleLoad {
        guard let engine, journeys.indices.contains(index) else { return VehicleLoad(snapshot: nil, problem: nil) }
        let generation = planGeneration
        var problem: String?
        if let key = KeyStore.load() {
            do {
                let needs = try await engine.vehicleNeeds()
                var failed = 0
                for feed in needs.feeds {
                    do {
                        let bytes = try await LiveClient().fetch(path: feed.path, key: key)
                        _ = try await engine.loadVehicleFeed(bytes, fetchedAt: Date())
                    } catch LiveError.rejected {
                        problem = LiveError.rejected.localizedDescription
                        break
                    } catch { failed += 1 }
                }
                if problem == nil, failed > 0 { problem = "Some vehicle feeds could not be fetched. Showing no vehicle positions for them." }
            } catch { problem = error.localizedDescription }
        }
        guard generation == planGeneration else { return VehicleLoad(snapshot: nil, problem: nil) }
        let snapshot = try? await engine.vehicleLegs(index: index, nowMs: Date().timeIntervalSince1970 * 1000, typed: typedSets, state: notesState)
        return VehicleLoad(snapshot: snapshot, problem: snapshot == nil ? (problem ?? "The vehicle view could not be built.") : problem)
    }

    /// The engine's view again with what is already loaded: no download. For a typed set number or a changed note.
    func vehicleSnapshot(index: Int) async -> VehicleSnapshot? {
        guard let engine, journeys.indices.contains(index) else { return nil }
        return try? await engine.vehicleLegs(index: index, nowMs: Date().timeIntervalSince1970 * 1000, typed: typedSets, state: notesState)
    }

    /// Downloads every vehicle feed for the browse screen. Returns a sentence when something went wrong.
    func fetchAllVehicles() async -> String? {
        guard let engine else { return "The engine is not ready." }
        guard let key = KeyStore.load() else { return "Add a Transport for NSW key in Settings to see live vehicles." }
        do {
            var failed = 0
            for feed in try await engine.vehiclesBrowseStart().feeds {
                do { try await engine.loadBrowseVehicleFeed(try await LiveClient().fetch(path: feed.path, key: key)) }
                catch LiveError.rejected { return LiveError.rejected.localizedDescription }
                catch { failed += 1 }
            }
            return failed > 0 ? "Some vehicle feeds could not be fetched." : nil
        } catch { return error.localizedDescription }
    }

    func browseVehicles(_ query: String) async -> BrowseResult? {
        guard let engine else { return nil }
        return try? await engine.vehiclesBrowse(q: query, nowMs: Date().timeIntervalSince1970 * 1000, state: notesState)
    }

    func crossingDefaults() async -> CrossingDefaults? {
        guard let engine else { return nil }
        return try? await engine.crossingDefaults()
    }

    private func applyNotes(_ list: NotesList, save: Bool) {
        notesState = list.state
        notes = list.notes
        notesProblem = save && !NotesStore.save(list.state) ? "The change could not be saved on this iPhone." : nil
    }

    private static func isoNow() -> String { ISO8601DateFormatter.notes.string(from: Date()) }

    /// Adds a note. Returns the engine's sentence when it refused (an empty note, a rating outside 1 to 5), nil when it was added.
    func addNote(target: NoteTarget, text: String, tags: String, rating: Int?, seenOn: String, route: String) async -> String? {
        guard let engine else { return "The engine is not ready." }
        let request = NoteAddRequest(state: notesState, id: UUID().uuidString, nowIso: Self.isoNow(), scope: target.scope, key: target.key, text: text,
                                     tags: tags.split(separator: ",").map(String.init), rating: rating, seenOn: seenOn, route: route.isEmpty ? nil : route)
        do {
            let change = try await engine.noteAdd(request)
            applyNotes(NotesList(state: change.state, notes: change.notes), save: change.ok)
            return change.ok ? nil : (change.error ?? "The note could not be added.")
        } catch { return error.localizedDescription }
    }

    func editNote(_ note: Note, text: String, tags: String, rating: Int?) async -> String? {
        guard let engine else { return "The engine is not ready." }
        do {
            let change = try await engine.noteEdit(state: notesState, id: note.id, nowIso: Self.isoNow(), text: text,
                                                   tags: tags.split(separator: ",").map(String.init), rating: .some(rating))
            applyNotes(NotesList(state: change.state, notes: change.notes), save: change.ok)
            return change.ok ? nil : (change.error ?? "The note could not be changed.")
        } catch { return error.localizedDescription }
    }

    func removeNote(_ note: Note) async {
        guard let engine, let list = try? await engine.noteRemove(state: notesState, id: note.id) else { return }
        applyNotes(list, save: true)
    }

    /// All notes as one JSON file's text, for the share sheet. Nil when the engine could not make it.
    func exportNotesJSON() async -> String? {
        guard let engine else { return nil }
        return try? await engine.notesExport(state: notesState, nowIso: Self.isoNow()).json
    }

    /// Merges an exported file into the notes already kept. Never deletes. Returns a plain sentence for the person.
    func importNotesJSON(_ json: String) async -> String {
        guard let engine else { return "The engine is not ready." }
        do {
            let result = try await engine.notesImport(state: notesState, json: json)
            if let error = result.error { return error }
            applyNotes(NotesList(state: result.state, notes: result.notes), save: true)
            var line = "Added \(result.added), updated \(result.updated), unchanged \(result.unchanged)."
            if result.skipped > 0 { line += " \(result.skipped) in the file were not valid notes and were skipped." }
            return notesProblem ?? line
        } catch { return error.localizedDescription }
    }

    private func applySaved(_ list: SavedList, save: Bool) {
        savedState = list.state
        savedRows = list.rows
        savedProblem = save && !SavedTripsStore.save(list.state) ? "The change could not be saved on this iPhone." : nil
    }
    /// Saves journey `index` of the latest plan. Returns a plain sentence for the person.
    func saveTrip(index: Int) async -> String {
        guard let engine, let lastQuery, journeys.indices.contains(index) else { return "Plan a journey first." }
        do {
            let list = try await engine.savedTripAdd(state: savedState ?? .object(["version": .number(1), "trips": .array([])]), id: UUID().uuidString, index: index,
                origin: lastQuery.origin, destination: lastQuery.destination, plannedDate: lastQuery.date, plannedDepartAt: lastQuery.departAt,
                passenger: lastQuery.passenger, nowMs: Date().timeIntervalSince1970 * 1000)
            if list.saved == true { applySaved(list, save: true); return savedProblem ?? "Saved. Open Saved trips to plan it again." }
            return list.reason ?? "Could not save the trip."
        } catch { return error.localizedDescription }
    }
    func renameSaved(_ row: SavedRow, to name: String) async {
        guard let engine, let savedState, let list = try? await engine.savedTripRename(state: savedState, id: row.id, name: name) else { return }
        applySaved(list, save: true)
    }
    func removeSaved(_ row: SavedRow) async {
        guard let engine, let savedState, let list = try? await engine.savedTripRemove(state: savedState, id: row.id) else { return }
        applySaved(list, save: true)
    }
    /// Plans a saved trip again, live, and says whether its own route is among the results. The saved journey is only a starting point.
    func openSaved(_ row: SavedRow, when: ReplanWhen) async {
        guard let engine, let q = try? await engine.savedTripReplan(trip: row.trip, when: when, nowMs: Date().timeIntervalSince1970 * 1000) else { return }
        tripMode = .single
        savedNote = nil
        await run(JourneyQuery(origin: q.origin, destination: q.destination, date: q.date, departAt: q.departAt, passenger: passenger.rawValue, party: partyForQuery))
        if journeys.isEmpty { return }
        if let m = try? await engine.savedTripMatch(trip: row.trip), let i = m.index {
            savedNote = "Your saved route \"\(row.name)\" is journey \(i + 1) below."
        } else {
            savedNote = "Your saved route \"\(row.name)\" is not running in this search. These are the other ways."
        }
    }

    // Walking pace (M7, v97). Plans already on screen are not re-planned; the next plan uses the new pace.
    /// Starts timing the walking legs of journey `index`, when the switch is on. Call when "Follow this journey" starts on a real position.
    func paceWatchStart(index: Int) async {
        guard let engine else { return }
        _ = try? await engine.paceWatchStart(index: index, learn: learnWalks)
    }
    /// Gives the engine one REAL position fix. Never call this with a pretend position.
    func paceFeed(_ fix: LocationFeed.Fix) async {
        guard let engine, learnWalks else { return }
        let request = PaceFeedRequest(lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM, nowMs: fix.at.timeIntervalSince1970 * 1000)
        guard let fed = try? await engine.paceWatchFeed(request), fed.changed else { return }
        pace = fed.pace
        paceNote = PaceStore.save(fed.pace.state) ? nil : "The walk was learned for now but could not be saved on this iPhone."
    }
    func paceWatchStop() async { try? await engine?.paceWatchStop() }
    /// "Forget my pace": the log is emptied in the engine and on disk.
    func forgetPace() async {
        guard let engine, let empty = try? await engine.paceReset() else { return }
        pace = empty
        paceNote = PaceStore.save(empty.state) ? nil : "The pace was forgotten for now but the saved file could not be changed."
    }

    /// Plans the rest of the trip again from where and when the tracker says, to the same destination. The new journeys
    /// replace the list (the same as planning from the form), so the person picks which one to follow. Returns how many.
    @discardableResult
    func replan(from point: Point, readyAtSec: Double) async -> Int {
        guard let engine, let last = lastQuery else { return 0 }
        planning = true
        defer { planning = false }
        let query = JourneyQuery(origin: point, destination: last.destination, date: last.date, departAt: readyAtSec.rounded(.up), passenger: passenger.rawValue, party: partyForQuery)
        do {
            let result = try await engine.plan(query)
            lastQuery = query
            journeys = result.journeys
            fares = result.fares ?? []
            planGeneration += 1
            live = []
            liveState = .off
            message = result.journeys.isEmpty ? "No other way found from \(point.name ?? "here")." : nil
            planning = false
            await refreshLive()
            return result.journeys.count
        } catch {
            message = error.localizedDescription
            return 0
        }
    }

    /// Called after the key is saved or removed in Settings.
    func keyChanged() {
        hasKey = KeyStore.load() != nil
        live = []
        liveState = .off
        Task { await refreshLive() }
    }

    /// Downloads the realtime feeds for the trips in the latest plan and works out delays. Scheduled times stay on screen if
    /// anything fails; the reason is kept in `liveState`.
    func refreshLive() async {
        guard let engine, !journeys.isEmpty else { return }
        guard let key = KeyStore.load() else { liveState = .off; return }
        let generation = planGeneration
        liveState = .loading
        do {
            let needs = try await engine.liveNeeds()
            guard !needs.tripIds.isEmpty else { liveState = .off; return }
            var problems: [String] = []
            var loaded = 0
            var rejected = false
            for feed in needs.feeds {
                do {
                    let bytes = try await LiveClient().fetch(path: feed.path, key: key)
                    _ = try await engine.loadLiveFeed(bytes, fetchedAt: Date())
                    loaded += 1
                } catch LiveError.rejected {
                    rejected = true
                    break
                } catch {
                    problems.append("\(feed.id): \(error.localizedDescription)")
                }
            }
            // Service alerts: one feed for every mode, about the network rather than this plan, so the engine keeps them across
            // plans and they are fetched again only when older than `alertsMaxAgeSec`.
            if !rejected, let alertsFeed = needs.alerts, Self.alertsDue(lastFetchedMs: needs.alertsFetchedAtMs ?? 0, now: Date()) {
                do {
                    let bytes = try await LiveClient().fetch(path: alertsFeed.path, key: key)
                    _ = try await engine.loadAlertsFeed(bytes, fetchedAt: Date())
                    loaded += 1
                } catch LiveError.rejected {
                    rejected = true
                } catch {
                    problems.append("alerts: \(error.localizedDescription)")
                }
            } else if needs.alerts != nil, (needs.alertsFetchedAtMs ?? 0) > 0 {
                loaded += 1 // alerts from a recent download still count as live information
            }
            guard generation == planGeneration else { return }
            if rejected { liveState = .failed(LiveError.rejected.localizedDescription); return }
            if loaded == 0 { liveState = .failed(problems.first ?? "No live data could be fetched."); return }
            live = try await engine.liveSummaries().summaries
            liveState = .updated(Date(), problem: problems.isEmpty ? nil : "Some live feeds could not be fetched.")
        } catch {
            guard generation == planGeneration else { return }
            liveState = .failed(error.localizedDescription)
        }
    }

    /// Alerts change slowly and the feed covers every mode, so it is downloaded at most every 5 minutes.
    nonisolated static let alertsMaxAgeSec: TimeInterval = 300

    /// Whether the alerts feed should be downloaded again. `lastFetchedMs` is 0 when it never was.
    nonisolated static func alertsDue(lastFetchedMs: Double, now: Date) -> Bool {
        lastFetchedMs <= 0 || now.timeIntervalSince1970 * 1000 - lastFetchedMs >= alertsMaxAgeSec * 1000
    }

    /// The live view of journey `index`, if there is one.
    func liveSummary(at index: Int) -> LiveSummary? {
        live.indices.contains(index) ? live[index] : nil
    }

    /// Runs a multi-stop request in the engine. The engine's own time is shown in the result, and the whole call in Timings.
    func runMultiStop(_ request: MultiStopRequest) async throws -> MultiStopResult {
        guard let engine else { throw BridgeError.scriptFailed("The engine has not started yet.") }
        let t0 = Date()
        let result = try await engine.planMultiStop(request)
        timings = "Several stops: \(Int(result.ms)) ms in the engine, \(ms(t0, Date())) ms in total, \(result.searches) searches (\(result.method) order, \(request.stops.count) stops)."
        return result
    }

    private func ms(_ a: Date, _ b: Date) -> Int { Int((b.timeIntervalSince(a) * 1000).rounded()) }
}

extension ISO8601DateFormatter {
    /// Note timestamps: UTC with milliseconds, like the web app's `toISOString()`, so the two sort and compare the same.
    static let notes: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
}
