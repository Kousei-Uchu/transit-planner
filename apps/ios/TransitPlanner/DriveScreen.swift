import MapKit
import SwiftUI

/// Plans a drive between two places: route on a map, then the turn-by-turn steps (v173), with live guidance from there (v176).
struct DriveScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var from: PlaceHit?
    @State private var to: PlaceHit?
    @State private var avoidTolls = false
    @State private var avoidMotorways = false
    @State private var result: DriveResult?
    @State private var problem: String?
    @State private var planning = false
    @State private var toll: String?
    @State private var pricing = false
    @State private var camera: MapCameraPosition = .automatic

    var body: some View {
        List {
            Section {
                DrivePlaceField(title: "From", place: $from)
                DrivePlaceField(title: "To", place: $to)
                Toggle("Avoid tolls", isOn: $avoidTolls)
                Toggle("Avoid motorways", isOn: $avoidMotorways)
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
    }

    @ViewBuilder
    private func routeSections(_ drive: DriveResult) -> some View {
        Section {
            Map(position: $camera) {
                DriveRouteLine(drive: drive)
                if let from { Marker(from.name, coordinate: CLLocationCoordinate2D(latitude: from.lat, longitude: from.lon)) }
                if let to { Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon)) }
            }
            .frame(height: 320)
            .listRowInsets(EdgeInsets())
            Text(summary(drive)).font(.headline)
            if let toll {
                Text(toll)
            } else {
                Button(pricing ? "Getting toll price..." : "Get toll price") { Task { await price(drive) } }
                    .disabled(pricing)
                Text("Sends this route to Transport for NSW.").font(.footnote).foregroundStyle(.secondary)
            }
            if !(drive.tunnels ?? []).isEmpty { Text("Dashed line: tunnel").font(.footnote).foregroundStyle(.secondary) }
            if let to {
                NavigationLink("Start guidance") {
                    DriveGuideScreen(drive: drive, to: to, avoid: avoidChoices).environmentObject(model)
                }
                .accessibilityIdentifier("startDriveButton")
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
        return avoid
    }

    private func clear() {
        result = nil
        problem = nil
        toll = nil
    }

    private func plan() async {
        guard let from, let to else { return }
        planning = true
        defer { planning = false }
        clear()
        let avoid = avoidChoices
        do {
            let drive = try await model.planDrive(DriveRequest(
                from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon),
                avoid: avoid.isEmpty ? nil : avoid))
            camera = .automatic // frame the new route
            result = drive
            if !drive.found { problem = reason(drive.reason) }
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
            toll = tollText(answer)
        } catch {
            guard result == drive else { return }
            // The shared message for a missing key talks about live times.
            toll = (error as? LiveError) == .noKey ? "Add your Transport for NSW key in Settings to get toll prices." : error.localizedDescription
        }
    }

    private func tollText(_ toll: DriveToll) -> String {
        guard toll.found, let low = toll.minCents, let high = toll.maxCents else { return "No toll price came back." }
        let money = { (cents: Int) in String(format: "$%.2f", Double(cents) / 100) }
        var text = "Tolls if you leave now: " + (low == high ? money(low) : "\(money(low)) to \(money(high))")
        if toll.harbour == "unknown" { text += ", plus the harbour toll" }
        if toll.unsure == true { text += " (uncertain: the route matched poorly)" }
        return text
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
        }
    }
}

/// A search box that becomes the chosen place: stops at once, then addresses and places from Apple Maps.
private struct DrivePlaceField: View {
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
