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
    let licence: String?
    /// Closed stretches to keep off when rerouting (v198).
    let closures: [[DriveRequest.Point]]

    init(drive: DriveResult, to: PlaceHit, avoid: [String: String], licence: String?, closures: [[DriveRequest.Point]] = []) {
        self.closures = closures
        _drive = State(initialValue: drive)
        self.to = to
        self.avoid = avoid
        self.licence = licence
    }

    @State private var view: DriveGuideView?
    @State private var started = false
    @State private var rerouting = false
    @State private var lastReroute = Date.distantPast
    /// A new route (v183) makes the price seen before guidance wrong.
    @State private var rerouted = false
    @State private var toll: String?
    @State private var pricing = false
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
                if rerouted, view.status != "arrived", (drive.tolledMetres ?? 0) > 0 { tollAhead }
            } else {
                Text("Waiting for your position...").foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Asked for by a tap, as on the planning screen, because it sends the route to TfNSW.
    @ViewBuilder private var tollAhead: some View {
        if let toll {
            Text(toll).font(.subheadline)
        } else {
            Button(pricing ? "Getting toll price..." : "New route: get toll price") { Task { await price() } }
                .buttonStyle(.bordered)
                .disabled(pricing)
            Text("Sends the new route to Transport for NSW.").font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func price() async {
        let asked = drive
        pricing = true
        defer { pricing = false }
        do {
            let answer = try await model.tollPrice(path: asked.path ?? [])
            guard drive == asked else { return } // rerouted again while waiting
            toll = DriveStyle.toll(answer, lead: "Tolls on the route ahead")
        } catch {
            guard drive == asked else { return }
            toll = (error as? LiveError) == .noKey ? "Add your Transport for NSW key in Settings to get toll prices." : error.localizedDescription
        }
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
            if let lanes = view.lanes { LaneStrip(lanes: lanes, label: view.laneText) }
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
                licence: licence, avoid: avoid.isEmpty ? nil : avoid, heading: fix.courseDeg,
                closures: closures.isEmpty ? nil : closures))
            guard next.found else { return }
            try await model.driveGuideStart()
            drive = next
            rerouted = true
            toll = nil
            view = nil
            problem = nil
        } catch { problem = error.localizedDescription }
    }
}

/// The lanes left to right: the ones to use are filled in, the ones to avoid are faded.
private struct LaneStrip: View {
    let lanes: [DriveLane]
    let label: String?

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(lanes.enumerated()), id: \.offset) { _, lane in
                HStack(spacing: 2) {
                    ForEach(lane.arrows, id: \.self) { Image(systemName: symbol($0)) }
                }
                .frame(minWidth: 36, minHeight: 36)
                .padding(.horizontal, 4)
                .foregroundStyle(lane.role == "recommended" ? Color.white : Color.primary)
                .background(lane.role == "recommended" ? Color.blue : Color.gray.opacity(0.2), in: RoundedRectangle(cornerRadius: 6))
                .opacity(lane.role == "avoid" || lane.role == "blocked" ? 0.4 : 1)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "Lane guide")
    }

    private func symbol(_ arrow: String) -> String {
        switch arrow {
        case "left", "sharp_left": return "arrow.turn.up.left"
        case "right", "sharp_right": return "arrow.turn.up.right"
        case "slight_left", "merge_left": return "arrow.up.left"
        case "slight_right", "merge_right": return "arrow.up.right"
        case "u_turn": return "arrow.uturn.down"
        default: return "arrow.up"
        }
    }
}
