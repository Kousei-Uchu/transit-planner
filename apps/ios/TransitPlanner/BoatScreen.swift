import MapKit
import SwiftUI

/// Plans a boat route (v189): pick two points by name or by tapping the map, then see the line, the legs and what was not checked.
/// A planning aid only, with no live guidance.
struct BoatScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var from: PlaceHit?
    @State private var to: PlaceHit?
    @AppStorage("boatKnots") private var knots = 20.0
    @AppStorage("boatDraught") private var draught = 0.5
    @AppStorage("boatFuel") private var fuel = 0.0
    @State private var result: BoatResult?
    @State private var problem: String?
    @State private var planning = false
    @State private var asked: BoatRequest?
    @State private var guiding = false
    @State private var camera: MapCameraPosition = .region(MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: -33.84, longitude: 151.23),
        span: MKCoordinateSpan(latitudeDelta: 0.12, longitudeDelta: 0.12)))

    var body: some View {
        List {
            Section {
                Text("A planning aid, not a certified navigation system. Always check current official charts, and never treat a route as safe.")
                    .font(.footnote).foregroundStyle(.orange)
                DrivePlaceField(title: "From", place: $from)
                DrivePlaceField(title: "To", place: $to)
                map
                Text("Tap the map to set the start, then the destination.").font(.footnote).foregroundStyle(.secondary)
            }
            Section("Boat") {
                LabeledContent("Cruising speed (knots)") { number($knots) }
                LabeledContent("Draught (m)") { number($draught) }
                LabeledContent("Fuel (L per hour, optional)") { number($fuel) }
                Button(planning ? "Planning..." : "Plan route") { Task { await plan() } }
                    .disabled(planning || from == nil || to == nil || knots <= 0 || draught <= 0)
                if let problem { Text(problem).foregroundStyle(.secondary) }
            }
            if let route = result, route.found { results(route) }
        }
        .navigationTitle("Boat")
        .navigationDestination(isPresented: $guiding) {
            if let result, let asked {
                BoatGuideScreen(route: result, asked: asked).environmentObject(model)
            }
        }
        .onChange(of: from) { clear() }
        .onChange(of: to) { clear() }
        .onChange(of: knots) { clear() }
        .onChange(of: draught) { clear() }
        .onChange(of: fuel) { clear() }
    }

    private var map: some View {
        MapReader { proxy in
            Map(position: $camera) {
                if let from { Marker("Start", coordinate: CLLocationCoordinate2D(latitude: from.lat, longitude: from.lon)).tint(.green) }
                if let to { Marker("Destination", coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon)) }
                if let path = result?.path {
                    MapPolyline(coordinates: path.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }).stroke(.blue, lineWidth: 4)
                }
            }
            .onTapGesture { point in
                guard let at = proxy.convert(point, from: .local) else { return }
                let picked = PlaceHit(name: "Point on map", lat: at.latitude, lon: at.longitude, modes: [], stopCount: 0)
                if from == nil { from = picked } else { to = picked }
            }
        }
        .frame(height: 340)
        .listRowInsets(EdgeInsets())
    }

    private func number(_ value: Binding<Double>) -> some View {
        TextField("0", value: value, format: .number)
            .keyboardType(.decimalPad)
            .multilineTextAlignment(.trailing)
    }

    @ViewBuilder private func results(_ route: BoatResult) -> some View {
        Section("Route") {
            Text("About \(max(1, Int((route.minutes ?? 0).rounded()))) min, \(miles(route.metres ?? 0))").font(.headline)
            if let litres = route.litres { Text(String(format: "About %.0f L of fuel, before any reserve", litres.rounded(.up))) }
            if (route.movedStartM ?? 0) > 0 { Text("Starts \(Int(route.movedStartM ?? 0)) m from your point, in clear water.") }
            if (route.movedEndM ?? 0) > 0 { Text("Ends \(Int(route.movedEndM ?? 0)) m from your point, in clear water.") }
            ForEach(route.warnings ?? [], id: \.self) { Text($0).font(.footnote).foregroundStyle(.orange) }
            Button("Start guidance") { guiding = true }.buttonStyle(.borderedProminent)
        }
        Section("Legs") {
            ForEach(Array((route.legs ?? []).enumerated()), id: \.offset) { _, leg in
                LabeledContent(String(format: "Heading %03.0f\u{00B0} true", leg.bearingDeg), value: miles(leg.metres))
            }
        }
        Section {
            Text("Water file made \(route.made). Shallow water and speed zones: Transport for NSW, CC BY 3.0 AU. Coast and rivers: OpenStreetMap contributors.")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func miles(_ metres: Double) -> String { String(format: "%.1f nautical miles", metres / 1852) }

    private func clear() {
        result = nil
        problem = nil
    }

    private func plan() async {
        guard let from, let to else { return }
        planning = true
        defer { planning = false }
        clear()
        let asked = BoatRequest(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon),
                                cruiseKnots: knots, draughtM: draught, fuelLitresPerHour: fuel > 0 ? fuel : nil)
        do {
            let route = try await model.planBoat(asked)
            guard self.from == from, self.to == to else { return }
            self.asked = asked
            result = route
            if !route.found { problem = reason(route.reason) }
        } catch {
            problem = "Could not plan: \(error.localizedDescription)"
        }
    }

    private func reason(_ code: String?) -> String {
        switch code {
        case "outside-area": return "Outside the waters in the file (around Sydney)."
        case "no-water-near-start": return "No clear water within 200 m of the start."
        case "no-water-near-end": return "No clear water within 200 m of the destination."
        case "too-far": return "Too far to plan in one go. Try a nearer destination."
        default: return "No route found that keeps off land and shallow water."
        }
    }
}
