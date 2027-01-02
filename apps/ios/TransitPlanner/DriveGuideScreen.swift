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
    /// The walk that follows the drive, offered on arrival (v201).
    let walkAfter: WalkGuidable.Walk?

    init(drive: DriveResult, to: PlaceHit, avoid: [String: String], licence: String?, closures: [[DriveRequest.Point]] = [], walkAfter: WalkGuidable.Walk? = nil) {
        self.closures = closures
        self.walkAfter = walkAfter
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
    /// Off once the map is dragged, until Recentre (v208).
    @State private var following = true
    @State private var walking = false
    /// The last course from GPS; nil until the phone has moved.
    @State private var course: Double?

    /// A full-screen map, the next turn across the top, and arrival along the bottom (v208).
    var body: some View {
        Map(position: $camera) {
            DriveRouteLine(drive: drive)
            Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon))
            UserAnnotation()
        }
        .mapControls { MapCompass() }
        .simultaneousGesture(DragGesture(minimumDistance: 10).onChanged { _ in following = false })
        .safeAreaInset(edge: .top) { banner }
        .safeAreaInset(edge: .bottom) { arrivalBar }
        .toolbar(.hidden, for: .navigationBar)
        .fullScreenCover(isPresented: $walking) {
            if let walkAfter { WalkGuideScreen(walk: walkAfter, journeyIndex: -1).environmentObject(model) }
        }
        .task { await begin() }
        .onAppear { location.start(background: true); UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear {
            location.stop(); speaker.stop(); UIApplication.shared.isIdleTimerDisabled = false
            Task { await model.driveGuideStop() }
        }
        .onChange(of: location.fix) { _, fix in
            if let fix {
                follow(fix)
                Task { await step(fix) }
            }
        }
    }

    @ViewBuilder private var banner: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
            } else if location.denied {
                Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services.")
            } else if rerouting {
                Text("Finding a new route...").font(.title3.weight(.semibold))
            } else if let view {
                status(view)
                if rerouted, view.status != "arrived", (drive.tolledMetres ?? 0) > 0 { tollAhead }
            } else {
                Text("Waiting for your position...")
            }
        }
        .navBanner()
    }

    private var arrivalBar: some View {
        NavBar(speak: $speak, following: following, recentre: {
            following = true
            if let fix = location.fix { follow(fix) }
        }, muted: { speaker.stop() }) {
            if let view, view.status != "arrived" { NavArrival(seconds: view.secondsLeft, metres: view.leftM) }
        }
    }

    /// Looks ahead from behind the car. The last course is kept while stopped, and faster means further out.
    private func follow(_ fix: LocationFeed.Fix) {
        if let heading = fix.courseDeg { course = heading }
        let route = (drive.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        let facing = course ?? NavCamera.heading(along: route, from: fix) ?? 0
        guard following else { return }
        withAnimation(.linear(duration: 1)) { camera = NavCamera.behind(fix, course: facing, nearest: 450) }
    }

    /// Asked for by a tap, as on the planning screen, because it sends the route to TfNSW.
    @ViewBuilder private var tollAhead: some View {
        if let toll {
            Text(toll).font(.subheadline)
        } else {
            Button(pricing ? "Getting toll price..." : "New route: get toll price") { Task { await price() } }
                .buttonStyle(.bordered)
                .disabled(pricing)
            Text("Sends the new route to Transport for NSW.").font(.footnote)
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
            if let walkAfter {
                Button("Walk to \(walkAfter.to.name)") { walking = true }
                .buttonStyle(.bordered)
            }
        } else {
            if view.status == "joining" {
                Text("You are not on the route yet.").font(.title3.weight(.semibold))
                Button("Route from where I am") { Task { await reroute() } }.buttonStyle(.bordered)
            } else if view.status == "off_route" {
                Text("You are off the route.").font(.title3.weight(.semibold))
            } else if let index = view.nextStep, let steps = drive.steps, steps.indices.contains(index) {
                HStack(spacing: 12) {
                    Image(systemName: DriveStyle.symbol(steps[index])).font(.system(size: 44, weight: .bold)).frame(width: 56)
                    VStack(alignment: .leading) {
                        Text(DriveStyle.distance(view.nextStepM ?? 0)).font(.timeStyle(.largeTitle))
                        Text(steps[index].text).font(.headline)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if let lanes = view.lanes { LaneStrip(lanes: lanes, label: view.laneText) }
            if view.status == "poor_signal" {
                Text("Weak position. Waiting for a better one.").font(.footnote)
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
        // Arrival ends the drive. Coming back from the walk must not ask the stopped guide for more.
        guard started, !rerouting, view?.status != "arrived" else { return }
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
                .foregroundStyle(lane.role == "recommended" ? Theme.brandDeep : Color.white)
                .background(lane.role == "recommended" ? Color.white : Color.white.opacity(0.2), in: RoundedRectangle(cornerRadius: 6))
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
