import MapKit
import SwiftUI

/// Plans a drive between two places: route on a map, then the turn-by-turn steps (v173). No live guidance yet.
struct DriveScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var from: PlaceHit?
    @State private var to: PlaceHit?
    @State private var avoidTolls = false
    @State private var avoidMotorways = false
    @State private var result: DriveResult?
    @State private var problem: String?
    @State private var planning = false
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
                MapPolyline(coordinates: (drive.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                    .stroke(.blue, style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round))
                if let from { Marker(from.name, coordinate: CLLocationCoordinate2D(latitude: from.lat, longitude: from.lon)) }
                if let to { Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon)) }
            }
            .frame(height: 320)
            .listRowInsets(EdgeInsets())
            Text(summary(drive)).font(.headline)
        }
        Section("Steps") {
            ForEach(Array((drive.steps ?? []).enumerated()), id: \.offset) { _, step in
                HStack(spacing: 12) {
                    Image(systemName: symbol(step)).frame(width: 24)
                    Text(step.text)
                    Spacer()
                    Text(distance(step.metres)).font(.footnote).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func clear() {
        result = nil
        problem = nil
    }

    private func plan() async {
        guard let from, let to else { return }
        planning = true
        defer { planning = false }
        clear()
        var avoid: [String: String] = [:]
        if avoidTolls { avoid["toll"] = "avoid" }
        if avoidMotorways { avoid["motorway"] = "avoid" }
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

    private func reason(_ code: String?) -> String {
        switch code {
        case "no-road-near-start": return "No road found near the start."
        case "no-road-near-end": return "No road found near the destination."
        default: return "No driving route found."
        }
    }

    private func summary(_ drive: DriveResult) -> String {
        var text = "\(Int(((drive.seconds ?? 0) / 60).rounded())) min, \(distance(drive.metres ?? 0))"
        if let tolled = drive.tolledMetres, tolled > 0 { text += ", includes \(distance(tolled)) of toll road" }
        return text
    }

    private func distance(_ metres: Double) -> String {
        if metres <= 0 { return "" }
        return metres >= 1000 ? String(format: "%.1f km", metres / 1000) : "\(Int((metres / 10).rounded()) * 10) m"
    }

    private func symbol(_ step: DriveStep) -> String {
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
