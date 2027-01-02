import MapKit
import SwiftUI

/// Plans a drive between two places: route on a map, then the turn-by-turn steps (v173), with live guidance from there (v176).
struct DriveScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var from: PlaceHit?
    @State private var to: PlaceHit?
    @State private var avoidTolls = false
    @State private var avoidMotorways = false
    @State private var avoidUnsealed = false
    /// The driver's own entry (v184), empty until stated. Kept between launches.
    @AppStorage("licence") private var licence = ""
    /// The car's fuel use and the pump price (v194), typed by the driver. Kept between launches.
    @AppStorage("carLitresPer100km") private var fuelUse = ""
    @AppStorage("fuelCentsPerLitre") private var fuelPrice = ""
    @State private var tollCost: DriveToll?
    @AppStorage("fuelType") private var fuelType = "U91"
    @State private var stations: [FuelReply.Station]?
    @State private var stationNote: String?
    @State private var findingFuel = false
    @State private var rules: LicenceInfo?
    @State private var hazards: RouteHazards?
    @State private var hazardNote: String?
    /// Closed stretches the shown route was planned around (v198).
    @State private var avoided: [[DriveRequest.Point]] = []
    @State private var parking: [ParkingReply.Option]?
    @State private var parkingNote: String?
    @State private var findingParking = false
    @State private var confirmPlates = false
    @State private var guiding = false
    @State private var result: DriveResult?
    @State private var problem: String?
    @State private var planning = false
    @State private var toll: String?
    @State private var trade: String?
    @State private var pricing = false
    @State private var camera: MapCameraPosition = .automatic

    init(from: PlaceHit? = nil, to: PlaceHit? = nil) {
        _from = State(initialValue: from)
        _to = State(initialValue: to)
    }

    var body: some View {
        List {
            Section {
                DrivePlaceField(title: "From", place: $from)
                DrivePlaceField(title: "To", place: $to)
                Toggle("Avoid tolls", isOn: $avoidTolls)
                Toggle("Avoid motorways", isOn: $avoidMotorways)
                Toggle("Avoid unsealed roads", isOn: $avoidUnsealed)
                Picker("Licence", selection: $licence) {
                    Text("Not stated").tag("")
                    Text("Learner").tag("L")
                    Text("Red P").tag("P1")
                    Text("Green P").tag("P2")
                    Text("Full").tag("full")
                }
                Button(planning ? "Planning..." : "Plan drive") { Task { await plan() } }
                    .disabled(from == nil || to == nil || planning)
            }
            if let problem { Text(problem).foregroundStyle(.secondary) }
            if let result, result.found { routeSections(result) }
        }
        .navigationTitle("Drive")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        // A changed end or preference makes the shown route stale.
        .onChange(of: from) { clear() }
        .onChange(of: to) { clear() }
        .onChange(of: avoidTolls) { clear() }
        .onChange(of: avoidMotorways) { clear() }
        .onChange(of: avoidUnsealed) { clear() }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink {
                    DrivePlacesScreen().environmentObject(model)
                } label: { Image(systemName: "mappin.slash") }
                    .accessibilityLabel("Areas to avoid and streets to prefer")
            }
        }
        .onChange(of: licence) { clear() }
        .onAppear {
            // Drive then walk may have left the engine following a route to a car park (v200).
            guard model.driveReplaced else { return }
            model.driveReplaced = false
            let closed = avoided
            Task { await plan(around: closed) }
        }
        .navigationDestination(isPresented: $guiding) {
            if let result, let to {
                DriveGuideScreen(drive: result, to: to, avoid: avoidChoices, licence: statedLicence, closures: avoided).environmentObject(model)
            }
        }
        .alert("L and P plates", isPresented: $confirmPlates) {
            Button("I am a passenger") { guiding = true }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(rules?.disclaimer ?? "")
        }
    }

    @ViewBuilder
    private func routeSections(_ drive: DriveResult) -> some View {
        Section {
            Map(position: $camera) {
                DriveRouteLine(drive: drive)
                if let from { Marker(from.name, coordinate: CLLocationCoordinate2D(latitude: from.lat, longitude: from.lon)) }
                if let to { Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon)) }
                ForEach(hazards?.hazards ?? []) { hazard in
                    Marker(hazard.title, systemImage: "exclamationmark.triangle.fill",
                           coordinate: CLLocationCoordinate2D(latitude: hazard.lat, longitude: hazard.lon))
                        .tint(.orange)
                }
            }
            .frame(height: 320)
            .listRowInsets(EdgeInsets())
            Text(summary(drive)).font(.headline)
            if let toll {
                Text(toll)
                if let trade { Text(trade) }
            } else {
                Button(pricing ? "Getting toll price..." : "Get toll price") { Task { await price(drive) } }
                    .disabled(pricing)
                Text(avoidTolls ? "Sends this route to Transport for NSW." : "Sends this route, and the one avoiding tolls, to Transport for NSW.").font(.footnote).foregroundStyle(.secondary)
            }
            if !(drive.tunnels ?? []).isEmpty { Text("Dashed line: tunnel").font(.footnote).foregroundStyle(.secondary) }
            if to != nil {
                Button("Start guidance") {
                    if rules?.disclaimer == nil { guiding = true } else { confirmPlates = true }
                }
                .accessibilityIdentifier("startDriveButton")
            }
        }
        Section("Live traffic") {
            if let hazards {
                if hazards.seconds > (drive.seconds ?? 0) {
                    Text("About \(Int((hazards.seconds / 60).rounded())) min with reported delays").font(.headline)
                }
                Text(hazards.basis).font(.footnote).foregroundStyle(.secondary)
                ForEach(hazards.hazards) { hazard in
                    VStack(alignment: .leading) {
                        Text(hazard.title)
                        Text(detail(hazard)).font(.footnote).foregroundStyle(hazard.closed ? Color.orange : Color.secondary)
                    }
                }
                if !hazards.hazards.isEmpty {
                    Text("Some may be on the other side of the road.").font(.footnote).foregroundStyle(.secondary)
                }
                if let found = hazards.closures, !found.isEmpty, drive.closuresIgnored != true {
                    // Keeps the closures already avoided, so the new route cannot go back through them.
                    Button("Plan around closed roads") { Task { await plan(around: avoided + found) } }
                        .disabled(planning)
                }
                if drive.closuresIgnored == true {
                    Text("No way around the closed roads was found. This route goes through them.").font(.footnote).foregroundStyle(.orange)
                } else if !avoided.isEmpty {
                    Text("This route keeps off roads reported closed.").font(.footnote).foregroundStyle(.secondary)
                }
            } else {
                Text(hazardNote ?? "Checking live traffic...").foregroundStyle(.secondary)
            }
        }
        fuelSection(drive)
        if let from, let to {
            Section {
                NavigationLink("Park, then walk the rest") {
                    DriveWalkScreen(from: from, to: to, avoid: avoidChoices, licence: statedLicence).environmentObject(model)
                }
                .accessibilityIdentifier("driveWalkLink")
            }
        }
        if to != nil { parkingSection(drive) }
        if let rules, !rules.reminders.isEmpty || !rules.bannedAreas.isEmpty {
            Section("Your licence") {
                if !rules.bannedAreas.isEmpty {
                    Text("You may not drive in \(rules.bannedAreas.formatted(.list(type: .and))). \(drive.parksKnown == true ? "Routes skip roads mapped inside them. Still follow the signs." : "The road file does not mark them yet, so routes do not avoid them.")")
                        .foregroundStyle(.orange)
                }
                ForEach(rules.reminders, id: \.self) { Text($0) }
                Text("NSW rules as checked on \(rules.checkedOn).").font(.footnote).foregroundStyle(.secondary)
            }
        }
        Section("Steps") {
            ForEach(Array((drive.steps ?? []).enumerated()), id: \.offset) { _, step in
                HStack(spacing: 12) {
                    Image(systemName: DriveStyle.symbol(step)).frame(width: 24)
                    Text(step.text)
                    Spacer()
                    Text(DriveStyle.distance(step.metres)).font(.footnote).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private var avoidChoices: [String: String] {
        var avoid: [String: String] = [:]
        if avoidTolls { avoid["toll"] = "avoid" }
        if avoidMotorways { avoid["motorway"] = "avoid" }
        if avoidUnsealed { avoid["unsealed"] = "avoid" }
        return avoid
    }

    private func fuelSection(_ drive: DriveResult) -> some View {
        Section("Fuel cost") {
            LabeledContent("Fuel use (L per 100 km)") { field($fuelUse, id: "fuelUseField") }
            LabeledContent("Price (cents per litre)") { field($fuelPrice, id: "fuelPriceField") }
            fuelPrices
            if let use = number(fuelUse), let price = number(fuelPrice) {
                let litres = (drive.metres ?? 0) / 1000 * use / 100
                let fuel = litres * price / 100
                Text("About \(money(fuel)) of fuel, \(String(format: "%.1f", litres)) L, one way").font(.headline)
                Text(total(fuel, drive))
                Text("Parking, servicing and wear are not counted. Traffic can raise fuel use.")
                    .font(.footnote).foregroundStyle(.secondary)
            } else {
                Text("Enter both to see the cost. Your car's trip computer or handbook gives the fuel use.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    /// Nearby pump prices; tapping one fills in the price.
    @ViewBuilder private var fuelPrices: some View {
        Picker("Fuel", selection: $fuelType) {
            Text("Unleaded 91").tag("U91")
            Text("E10").tag("E10")
            Text("Premium 95").tag("P95")
            Text("Premium 98").tag("P98")
            Text("Diesel").tag("DL")
            Text("Premium diesel").tag("PDL")
            Text("LPG").tag("LPG")
        }
        .onChange(of: fuelType) {
            stations = nil
            stationNote = nil
        }
        Button(findingFuel ? "Getting prices..." : "Get prices near the start") { Task { await findFuel() } }
            .disabled(from == nil || findingFuel)
        ForEach(stations ?? []) { station in
            Button {
                fuelPrice = String(format: "%.1f", station.centsPerLitre)
            } label: {
                VStack(alignment: .leading) {
                    Text("\(String(format: "%.1f", station.centsPerLitre)) c, \(station.name)")
                    Text("\(String(format: "%.1f", station.km)) km away, \(station.address)").font(.footnote).foregroundStyle(.secondary)
                    Text("Updated \(station.updated)").font(.footnote).foregroundStyle(.secondary)
                }
            }
            .foregroundStyle(.primary)
        }
        if stations?.isEmpty == true { Text("No prices for this fuel came back.") }
        if let stationNote { Text(stationNote).font(.footnote).foregroundStyle(.orange) }
        Text("Prices from NSW FuelCheck. Getting them sends your start point to the NSW Government.")
            .font(.footnote).foregroundStyle(.secondary)
    }

    private func findFuel() async {
        guard let from else { return }
        let asked = fuelType
        findingFuel = true
        defer { findingFuel = false }
        stationNote = nil
        do {
            let found = try await model.fuelPrices(near: .init(lat: from.lat, lon: from.lon), fuel: asked)
            guard self.from == from, fuelType == asked else { return }
            stations = found
        } catch {
            guard self.from == from, fuelType == asked else { return }
            stationNote = error.localizedDescription
        }
    }

    private func field(_ text: Binding<String>, id: String) -> some View {
        TextField("", text: text)
            .keyboardType(.decimalPad)
            .multilineTextAlignment(.trailing)
            .accessibilityIdentifier(id)
    }

    /// A typed figure above zero; some keyboards give a comma for the decimal point.
    private func number(_ text: String) -> Double? {
        guard let value = Double(text.replacingOccurrences(of: ",", with: ".")), value > 0 else { return nil }
        return value
    }

    private func money(_ dollars: Double) -> String { String(format: "$%.2f", dollars) }

    /// Fuel and tolls together, saying so when a toll is missing.
    private func total(_ fuel: Double, _ drive: DriveResult) -> String {
        if let toll = tollCost, toll.found, let low = toll.minCents, let high = toll.maxCents {
            let from = money(fuel + Double(low) / 100), to = money(fuel + Double(high) / 100)
            var text = "With tolls: " + (low == high ? from : "\(from) to \(to)")
            if toll.harbour == "unknown" { text += ", plus the harbour toll" }
            if toll.unsure == true { text += " (toll uncertain)" }
            return text
        }
        return (drive.tolledMetres ?? 0) > 0 ? "Tolls are not included yet: tap Get toll price." : "No toll road on this route."
    }

    private func parkingSection(_ drive: DriveResult) -> some View {
        Section("Park and ride nearby") {
            ForEach(parking ?? []) { park in
                VStack(alignment: .leading) {
                    Text(park.name)
                    Text("\(park.status), about \(park.walkMin) min walk").font(.footnote).foregroundStyle(.secondary)
                    Button("Drive here instead") {
                        to = PlaceHit(name: park.name, lat: park.lat, lon: park.lon, modes: [], stopCount: 0)
                    }
                    .buttonStyle(.borderless)
                }
            }
            if parking?.isEmpty == true { Text("No Park&Ride car park within 1.5 km of the destination.") }
            if let parkingNote { Text(parkingNote).font(.footnote).foregroundStyle(.secondary) }
            if parking == nil {
                Button(findingParking ? "Looking..." : "Find car parks") { Task { await findParking(drive) } }
                    .disabled(findingParking)
                Text("Station car parks only, so there are none near most places. The first search takes longer.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private func findParking(_ drive: DriveResult) async {
        guard let to else { return }
        findingParking = true
        defer { findingParking = false }
        parkingNote = nil
        do {
            let found = try await model.parking(near: .init(lat: to.lat, lon: to.lon))
            guard result == drive else { return }
            // Nothing read is not the same as nothing there.
            if found.options.isEmpty && found.missed > 0 {
                parkingNote = "Some car parks could not be read. Try again shortly."
                return
            }
            parking = found.options
            if found.missed > 0 { parkingNote = "Some car parks could not be read, so there may be more." }
        } catch {
            guard result == drive else { return }
            parkingNote = (error as? LiveError) == .noKey
                ? "Add your Transport for NSW key in Settings to see car parks."
                : "Car parks not available: \(error.localizedDescription)"
        }
    }

    private func loadHazards(_ drive: DriveResult) async {
        do {
            let found = try await model.hazards(path: drive.path ?? [], seconds: drive.seconds ?? 0)
            guard result == drive else { return } // the route changed while waiting
            hazards = found
        } catch {
            guard result == drive else { return }
            hazardNote = (error as? LiveError) == .noKey
                ? "Add your Transport for NSW key in Settings to see live traffic."
                : "Live traffic not available: \(error.localizedDescription)"
        }
    }

    private func detail(_ hazard: RouteHazards.Hazard) -> String {
        var parts: [String] = []
        if hazard.closed { parts.append("Road reported closed") }
        if let delay = hazard.delayMin { parts.append("\(Int(delay)) min delay reported") }
        if hazard.hoursVary { parts.append("Works hours vary") }
        return parts.isEmpty ? "No delay given" : parts.joined(separator: ", ")
    }

    private var statedLicence: String? { licence.isEmpty ? nil : licence }

    private func clear() {
        rules = nil
        hazards = nil
        hazardNote = nil
        avoided = []
        parking = nil
        parkingNote = nil
        result = nil
        problem = nil
        toll = nil
        tollCost = nil
        trade = nil
        stations = nil
        stationNote = nil
    }

    private func plan(around closures: [[DriveRequest.Point]] = []) async {
        guard let from, let to else { return }
        planning = true
        defer { planning = false }
        clear()
        let avoid = avoidChoices
        do {
            let drive = try await model.planDrive(DriveRequest(
                from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon),
                licence: statedLicence, avoid: avoid.isEmpty ? nil : avoid, closures: closures.isEmpty ? nil : closures))
            // Before the route is shown, so guidance cannot start ahead of the L and P notice.
            if drive.found, let stated = statedLicence { rules = try await model.licenceInfo(stated, seconds: drive.seconds ?? 0) }
            camera = .automatic // frame the new route
            avoided = closures
            result = drive
            if !drive.found { problem = reason(drive.reason) } else { Task { await loadHazards(drive) } }
        } catch {
            problem = error.localizedDescription
        }
    }

    private func price(_ drive: DriveResult) async {
        pricing = true
        defer { pricing = false }
        do {
            let answer = try await model.tollPrice(path: drive.path ?? [])
            guard result == drive else { return } // the route changed while waiting
            toll = DriveStyle.toll(answer, lead: "Tolls if you leave now")
            tollCost = answer
            if !avoidTolls, let shown = side(answer, drive), shown.maxCents > 0 { await compare(shown, with: drive) }
        } catch {
            guard result == drive else { return }
            // The shared message for a missing key talks about live times.
            toll = (error as? LiveError) == .noKey ? "Add your Transport for NSW key in Settings to get toll prices." : error.localizedDescription
        }
    }

    /// Plans the route that avoids tolls and says what taking it would save and cost.
    private func compare(_ shown: TollSide, with drive: DriveResult) async {
        guard let from, let to else { return }
        trade = "Checking the route without tolls..."
        var avoid = avoidChoices
        avoid["toll"] = "avoid"
        do {
            let other = try await model.planDrive(DriveRequest(
                from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon),
                licence: statedLicence, avoid: avoid, alternative: true, closures: avoided.isEmpty ? nil : avoided))
            guard result == drive else { return }
            guard other.found else {
                trade = "No route found that avoids tolls."
                return
            }
            let price = try await model.tollPrice(path: other.path ?? [], tolled: (other.tolledMetres ?? 0) > 0)
            guard result == drive else { return }
            guard let avoiding = side(price, other) else {
                trade = "No toll price came back for the route avoiding tolls."
                return
            }
            let text = try await model.tollCompare(TollCompareRequest(shown: shown, avoiding: avoiding))
            guard result == drive else { return }
            trade = text
        } catch {
            guard result == drive else { return }
            trade = "Could not compare with avoiding tolls: \(error.localizedDescription)"
        }
    }

    private func side(_ toll: DriveToll, _ drive: DriveResult) -> TollSide? {
        guard toll.found, let low = toll.minCents, let high = toll.maxCents, let seconds = drive.seconds else { return nil }
        return TollSide(minCents: low, maxCents: high, harbour: toll.harbour ?? "none", unsure: toll.unsure ?? false, seconds: seconds)
    }

    private func reason(_ code: String?) -> String {
        switch code {
        case "no-road-near-start": return "No road found near the start."
        case "no-road-near-end": return "No road found near the destination."
        default: return "No driving route found."
        }
    }

    private func summary(_ drive: DriveResult) -> String {
        var text = "\(Int(((drive.seconds ?? 0) / 60).rounded())) min, \(DriveStyle.distance(drive.metres ?? 0))"
        if let tolled = drive.tolledMetres, tolled > 0 { text += ", includes \(DriveStyle.distance(tolled)) of toll road" }
        return text
    }
}

/// Wording and arrows shared by the planning and guidance screens.
enum DriveStyle {
    static func distance(_ metres: Double) -> String {
        if metres <= 0 { return "" }
        return metres >= 1000 ? String(format: "%.1f km", metres / 1000) : "\(Int((metres / 10).rounded()) * 10) m"
    }

    /// A toll price in words, after `lead`.
    static func toll(_ toll: DriveToll, lead: String) -> String {
        guard toll.found, let low = toll.minCents, let high = toll.maxCents else { return "No toll price came back." }
        let money = { (cents: Int) in String(format: "$%.2f", Double(cents) / 100) }
        var text = "\(lead): " + (low == high ? money(low) : "\(money(low)) to \(money(high))")
        if toll.harbour == "unknown" { text += ", plus the harbour toll" }
        if toll.unsure == true { text += " (uncertain: the route matched poorly)" }
        return text
    }

    static func symbol(_ step: DriveStep) -> String {
        switch step.kind {
        case "depart": return "location.fill"
        case "arrive": return "flag.checkered"
        case "roundabout": return "arrow.triangle.capsulepath"
        case "uturn": return "arrow.uturn.down"
        default:
            let direction = step.direction ?? "straight"
            if direction.hasSuffix("left") { return direction.hasPrefix("slight") ? "arrow.up.left" : "arrow.turn.up.left" }
            if direction.hasSuffix("right") { return direction.hasPrefix("slight") ? "arrow.up.right" : "arrow.turn.up.right" }
            return "arrow.up"
        }
    }
}

/// The route on a map: solid above ground, dashed and paler in tunnels.
struct DriveRouteLine: MapContent {
    let drive: DriveResult

    private struct Stretch: Identifiable {
        var id: Int
        var tunnel: Bool
        var coordinates: [CLLocationCoordinate2D]
    }

    private var stretches: [Stretch] {
        let points = (drive.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        var out: [Stretch] = []
        var done = 0
        func add(_ from: Int, _ to: Int, tunnel: Bool) {
            if to > from { out.append(Stretch(id: from, tunnel: tunnel, coordinates: Array(points[from...to]))) }
        }
        for run in drive.tunnels ?? [] where run.count == 2 && run[0] >= done && run[1] < points.count {
            add(done, run[0], tunnel: false)
            add(run[0], run[1], tunnel: true)
            done = run[1]
        }
        add(done, points.count - 1, tunnel: false)
        return out
    }

    var body: some MapContent {
        ForEach(stretches) { stretch in
            MapPolyline(coordinates: stretch.coordinates)
                .stroke(Color.blue.opacity(stretch.tunnel ? 0.65 : 1),
                        style: StrokeStyle(lineWidth: 5, lineCap: stretch.tunnel ? .butt : .round, lineJoin: .round,
                                           dash: stretch.tunnel ? [8, 6] : []))
                .mapOverlayLevel(level: .aboveLabels)
        }
    }
}

/// A search box that becomes the chosen place: stops at once, then addresses and places from Apple Maps.
struct DrivePlaceField: View {
    let title: String
    @Binding var place: PlaceHit?
    @EnvironmentObject private var model: PlannerModel
    @State private var text = ""
    @State private var hits: [PlaceHit] = []

    var body: some View {
        if let chosen = place {
            HStack {
                Text("\(title): \(chosen.name)")
                Spacer()
                Button("Change") {
                    place = nil
                    text = ""
                }
                .buttonStyle(.borderless)
            }
        } else {
            TextField(title, text: $text)
                .autocorrectionDisabled()
                // Restarts on each keystroke, so only a pause in typing searches.
                .task(id: text) {
                    hits = []
                    try? await Task.sleep(for: .milliseconds(300))
                    if Task.isCancelled { return }
                    let stops = await model.search(text)
                    if Task.isCancelled { return }
                    hits = Array(stops.prefix(3))
                    let others = await PlaceLookup.apple(text)
                    if Task.isCancelled { return }
                    hits += others
                }
            ForEach(hits) { hit in
                Button {
                    place = hit
                } label: {
                    Label {
                        VStack(alignment: .leading) {
                            Text(hit.name)
                            if let detail = hit.detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
                        }
                    } icon: {
                        Image(systemName: hit.kind.symbol)
                    }
                }
                .foregroundStyle(.primary)
            }
        }
    }
}
