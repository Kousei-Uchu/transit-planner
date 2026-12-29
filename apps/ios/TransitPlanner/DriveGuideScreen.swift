import MapKit
import SwiftUI
import UIKit

/// Live guidance for a planned drive (v176): the car on the map, the next turn, spoken instructions and a new route after a wrong turn.
/// The engine decides what is said and when; this screen feeds it positions and shows the answer.
struct DriveGuideScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @StateObject private var location = LocationFeed()
    @State private var drive: DriveResult
    let to: PlaceHit
    let avoid: [String: String]

    init(drive: DriveResult, to: PlaceHit, avoid: [String: String]) {
        _drive = State(initialValue: drive)
        self.to = to
        self.avoid = avoid
    }

    @State private var view: DriveGuideView?
    @State private var started = false
    @State private var rerouting = false
    @State private var lastReroute = Date.distantPast
    @State private var problem: String?
    @State private var speak = true
    @State private var speaker = WalkSpeaker()
    @State private var camera: MapCameraPosition = .userLocation(followsHeading: true, fallback: .automatic)

    var body: some View {
        VStack(spacing: 0) {
            card.padding()
            Map(position: $camera) {
                DriveRouteLine(drive: drive)
                Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon))
                UserAnnotation()
            }
            .mapControls { MapUserLocationButton(); MapCompass() }
        }
        .navigationTitle("Guidance")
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
            Task { await model.driveGuideStop() }
        }
        .onChange(of: location.fix) { _, fix in
            if let fix { Task { await step(fix) } }
        }
    }

    @ViewBuilder private var card: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let problem {
                Text(problem).foregroundStyle(.red)
            } else if location.denied {
                Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services.")
            } else if rerouting {
                Text("Finding a new route...").font(.title3.weight(.semibold))
            } else if let view {
                status(view)
            } else {
                Text("Waiting for your position...").foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func status(_ view: DriveGuideView) -> some View {
        if view.status == "arrived" {
            Label("You have arrived.", systemImage: "flag.checkered").font(.title3.weight(.semibold))
        } else {
            if view.status == "joining" {
                Text("You are not on the route yet.").font(.title3.weight(.semibold))
                Button("Route from where I am") { Task { await reroute() } }.buttonStyle(.borderedProminent)
            } else if view.status == "off_route" {
                Text("You are off the route.").font(.title3.weight(.semibold))
            } else if let index = view.nextStep, let steps = drive.steps, steps.indices.contains(index) {
                HStack(spacing: 12) {
                    Image(systemName: DriveStyle.symbol(steps[index])).font(.title).frame(width: 36)
                    VStack(alignment: .leading) {
                        Text(DriveStyle.distance(view.nextStepM ?? 0)).font(.title2.weight(.bold))
                        Text(steps[index].text).font(.headline)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            Text("\(Int((view.secondsLeft / 60).rounded(.up))) min, \(DriveStyle.distance(view.leftM)) left")
                .font(.subheadline).foregroundStyle(.secondary)
            if view.status == "poor_signal" {
                Text("Weak position. Waiting for a better one.").font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private func begin() async {
        guard !started else { return }
        do {
            try await model.driveGuideStart()
            started = true
            if let fix = location.fix { await step(fix) }
        } catch { problem = error.localizedDescription }
    }

    private func step(_ fix: LocationFeed.Fix) async {
        guard started, !rerouting else { return }
        do {
            let next = try await model.driveGuideStep(DriveFix(
                lat: fix.lat, lon: fix.lon, tSec: ProcessInfo.processInfo.systemUptime, accuracyM: fix.accuracyM, speedMps: fix.speedMps))
            view = next
            if speak, let words = next.speech { speaker.say(words) }
            // Not more than once every 15 seconds, so a car park or a bad signal does not plan over and over.
            if next.reroute, Date().timeIntervalSince(lastReroute) > 15 { await reroute() }
        } catch { problem = error.localizedDescription }
    }

    /// Plans again from the current position and guides the new route. The old one stays if none is found.
    private func reroute() async {
        guard let fix = location.fix, !rerouting else { return }
        rerouting = true
        defer { rerouting = false }
        lastReroute = Date()
        do {
            let next = try await model.planDrive(DriveRequest(
                from: .init(lat: fix.lat, lon: fix.lon), to: .init(lat: to.lat, lon: to.lon),
                avoid: avoid.isEmpty ? nil : avoid, heading: fix.courseDeg))
            guard next.found else { return }
            try await model.driveGuideStart()
            drive = next
            view = nil
            problem = nil
        } catch { problem = error.localizedDescription }
    }
}
