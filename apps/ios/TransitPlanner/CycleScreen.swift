import Charts
import MapKit
import SwiftUI

/// Plans a ride (v188): the route on a map with the stretches to push the bike dashed, and its steps. No live guidance yet.
struct CycleScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var from: PlaceHit?
    @State private var to: PlaceHit?
    @State private var style = "safer"
    @AppStorage("cycleAvoidUnpaved") private var avoidUnpaved = false
    @State private var result: CycleResult?
    @State private var problem: String?
    @State private var planning = false
    @State private var camera: MapCameraPosition = .automatic

    var body: some View {
        List {
            Section {
                DrivePlaceField(title: "From", place: $from)
                DrivePlaceField(title: "To", place: $to)
                Picker("Route", selection: $style) {
                    Text("Quieter").tag("safer")
                    Text("Faster").tag("faster")
                }
                .pickerStyle(.segmented)
                Toggle("Avoid unpaved", isOn: $avoidUnpaved)
                Button(planning ? "Planning..." : "Plan ride") { Task { await plan() } }
                    .disabled(planning || from == nil || to == nil)
                if let problem { Text(problem).foregroundStyle(.secondary) }
            }
            if let ride = result, ride.found { results(ride) }
        }
        .navigationTitle("Cycle")
        .onChange(of: from) { clear() }
        .onChange(of: to) { clear() }
        .onChange(of: style) { clear() }
        .onChange(of: avoidUnpaved) { clear() }
    }

    @ViewBuilder private func results(_ ride: CycleResult) -> some View {
        let line = (ride.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        Section {
            Text("About \(max(1, Int(((ride.seconds ?? 0) / 60).rounded()))) min, \(distance(ride.metres ?? 0))").font(.headline)
            if (ride.walkingMetres ?? 0) >= 1 { Text("Push the bike for \(distance(ride.walkingMetres ?? 0)) (dashed).") }
            if (ride.unpavedMetres ?? 0) >= 1 { Text("Unpaved for \(distance(ride.unpavedMetres ?? 0)) (brown).") } else { Text("No stretch is marked unpaved.") }
            if (ride.unknownSurfaceMetres ?? 0) >= 50 { Text("Surface not recorded for \(distance(ride.unknownSurfaceMetres ?? 0)).").foregroundStyle(.secondary) }
            if let climb = ride.climbM {
                Text("Climbs \(Int(climb.rounded())) m, descends \(Int((ride.descentM ?? 0).rounded())) m. Steepest uphill about \(Int((ride.steepestPercent ?? 0).rounded()))%.")
            } else {
                Text("Hills are not counted: the cycling file has no heights.")
            }
            Text("Heights are approximate. Check signs: map data can be wrong or out of date.").font(.footnote).foregroundStyle(.secondary)
            Map(position: $camera) {
                MapPolyline(coordinates: line).stroke(.green, lineWidth: 5)
                ForEach(Array((ride.walking ?? []).enumerated()), id: \.offset) { _, run in
                    if run.count == 2, run[0] >= 0, run[1] < line.count, run[0] < run[1] {
                        MapPolyline(coordinates: Array(line[run[0]...run[1]]))
                            .stroke(.orange, style: StrokeStyle(lineWidth: 5, dash: [6, 6]))
                    }
                }
                ForEach(Array((ride.unpaved ?? []).enumerated()), id: \.offset) { _, run in
                    if run.count == 2, run[0] >= 0, run[1] < line.count, run[0] < run[1] {
                        MapPolyline(coordinates: Array(line[run[0]...run[1]])).stroke(.brown, lineWidth: 5)
                    }
                }
                if let to { Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon)) }
            }
            .frame(height: 320)
            .listRowInsets(EdgeInsets())
        }
        if let profile = ride.profile, profile.count > 1 {
            Section("Height (m) along the ride (km)") {
                Chart(Array(profile.enumerated()), id: \.offset) { _, p in
                    if p.count == 2 {
                        LineMark(x: .value("Distance", p[0] / 1000), y: .value("Height", p[1]))
                    }
                }
                .frame(height: 140)
            }
        }
        Section("Steps") {
            ForEach(Array((ride.steps ?? []).enumerated()), id: \.offset) { _, step in
                HStack {
                    Image(systemName: DriveStyle.symbol(step)).frame(width: 28)
                    Text(step.text)
                    Spacer()
                    if step.metres > 0 { Text(distance(step.metres)).font(.footnote).foregroundStyle(.secondary) }
                }
            }
        }
    }

    private func distance(_ metres: Double) -> String {
        metres < 950 ? "\(Int((metres / 10).rounded()) * 10) m" : String(format: "%.1f km", metres / 1000)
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
        let asked = CycleRequest(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon), style: style, avoidUnpaved: avoidUnpaved)
        do {
            let ride = try await model.planCycle(asked)
            guard self.from == from, self.to == to, style == asked.style, avoidUnpaved == asked.avoidUnpaved else { return }
            camera = .automatic
            result = ride
            if !ride.found {
                problem = ride.reason == "no-road-near-start" ? "No road or path near the start."
                    : ride.reason == "no-road-near-end" ? "No road or path near the destination." : "No route found."
            }
        } catch {
            problem = "Could not plan: \(error.localizedDescription)"
        }
    }
}
