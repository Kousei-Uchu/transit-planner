import MapKit
import SwiftUI

/// Follows a planned boat route (v198). The engine decides what is said; this screen reads the position and shows it.
/// It never changes route by itself: off the route, a new one is offered. Not compiled or tried on the water yet.
struct BoatGuideScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @StateObject private var location = LocationFeed()
    @State private var route: BoatResult
    /// What the route was planned with, so a new one uses the same boat and destination.
    private let asked: BoatRequest
    /// Set when the route is a sail (v203): a new one is then planned with the same wind and boat.
    private let sail: SailRequest?

    init(route: BoatResult, asked: BoatRequest, sail: SailRequest? = nil) {
        _route = State(initialValue: route)
        self.asked = asked
        self.sail = sail
    }

    @State private var view: BoatGuideView?
    @State private var started = false
    @State private var replanning = false
    @State private var note: String?
    @State private var problem: String?
    @State private var speak = true
    @State private var speaker = WalkSpeaker()
    @State private var camera: MapCameraPosition = .userLocation(followsHeading: true, fallback: .automatic)
    /// Without a new fix the engine still has to be asked, so that a lost position is reported.
    private let tick = Timer.publish(every: 5, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(spacing: 0) {
            card.padding()
            Map(position: $camera) {
                MapPolyline(coordinates: (route.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                    .stroke(.blue, lineWidth: 5)
                Marker("Destination", coordinate: CLLocationCoordinate2D(latitude: asked.to.lat, longitude: asked.to.lon))
                UserAnnotation()
            }
            .mapControls { MapUserLocationButton(); MapCompass() }
        }
        .navigationTitle("On the water")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    speak.toggle()
                    if !speak { speaker.stop() }
                } label: { Image(systemName: speak ? "speaker.wave.2" : "speaker.slash") }
                    .accessibilityLabel(speak ? "Mute directions" : "Speak directions")
            }
        }
        .task { await begin() }
        .onAppear { location.start(background: true); UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear {
            location.stop(); speaker.stop(); UIApplication.shared.isIdleTimerDisabled = false
            Task { await model.boatGuideStop() }
        }
        .onChange(of: location.fix) { _, fix in
            if let fix { Task { await step(fix) } }
        }
        .onReceive(tick) { _ in
            // Only when the phone has gone quiet; fresh fixes are handled above.
            if let last = location.fix, Date().timeIntervalSince(last.at) > 5 { Task { await step(nil) } }
        }
    }

    @ViewBuilder private var card: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let problem {
                Text(problem).foregroundStyle(.red)
            } else if location.denied {
                Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services.")
            } else if let view {
                status(view)
            } else {
                Text("Waiting for your position...").foregroundStyle(.secondary)
            }
            if let note { Text(note).font(.footnote).foregroundStyle(.secondary) }
            Text("A planning aid only. Keep watch and follow the marks you can see.")
                .font(.footnote).foregroundStyle(.orange)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func status(_ view: BoatGuideView) -> some View {
        switch view.status {
        case "arrived":
            Label("You have arrived.", systemImage: "flag.checkered").font(.title3.weight(.semibold))
        case "lost":
            Label(view.accuracyNote, systemImage: "location.slash").foregroundStyle(.red)
        default:
            if view.status == "off_route" {
                Text("\(distance(view.offByM ?? 0)) off the route").font(.title3.weight(.semibold))
                Button(replanning ? "Planning..." : "Plan from where I am") { Task { await replan() } }
                    .buttonStyle(.borderedProminent)
                    .disabled(replanning)
            } else {
                if let heading = view.headingDeg {
                    Text(String(format: "Head %03.0f\u{00B0} true", heading)).font(.title.weight(.bold))
                }
                if let instruction = view.instruction { Text(instruction).font(.headline) }
            }
            Text("\(distance(view.remainingM ?? 0)) to go, about \(max(1, Int((view.etaMinutes ?? 0).rounded()))) min")
                .font(.subheadline).foregroundStyle(.secondary)
            if !view.accuracyNote.isEmpty { Text(view.accuracyNote).font(.footnote).foregroundStyle(.orange) }
        }
    }

    private func distance(_ metres: Double) -> String {
        metres < 1000 ? "\(Int(metres.rounded())) m" : String(format: "%.1f nautical miles", metres / 1852)
    }

    private func begin() async {
        guard !started else { return }
        do {
            try await model.boatGuideStart(path: route.path ?? [])
            started = true
            if let fix = location.fix { await step(fix) }
        } catch { problem = error.localizedDescription }
    }

    private func step(_ fix: LocationFeed.Fix?) async {
        guard started else { return }
        do {
            // A projected step uses the time now; a real fix uses the time it was taken.
            let next = try await model.boatGuideStep(BoatGuideFix(
                nowMs: (fix?.at ?? Date()).timeIntervalSince1970 * 1000, cruiseKnots: asked.cruiseKnots,
                lat: fix?.lat, lon: fix?.lon, accuracyM: fix?.accuracyM, speedMps: fix?.speedMps, courseDeg: fix?.courseDeg))
            view = next
            if speak, let words = next.speech { speaker.say(words) }
        } catch { problem = error.localizedDescription }
    }

    /// Only when asked. The old route stays if none is found.
    private func replan() async {
        guard let fix = location.fix, !replanning else { return }
        replanning = true
        defer { replanning = false }
        note = nil
        var request = asked
        request.from = .init(lat: fix.lat, lon: fix.lon)
        do {
            let next: BoatResult
            if var again = sail {
                again.from = request.from
                next = try await model.planSail(again).asRoute
            } else {
                next = try await model.planBoat(request)
            }
            guard next.found, let path = next.path else {
                note = "No new route found from here. Keeping the old one."
                return
            }
            try await model.boatGuideStart(path: path)
            route = next
            view = nil
        } catch { problem = error.localizedDescription }
    }
}
