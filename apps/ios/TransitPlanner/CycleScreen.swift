import Charts
import MapKit
import SwiftUI
import UIKit

/// Plans a ride (v188): the route on a map with the stretches to push the bike dashed, and its steps, with live guidance from there (v196).
struct CycleScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var from: PlaceHit?
    @State private var to: PlaceHit?
    @State private var style = "safer"
    @AppStorage("cycleAvoidUnpaved") private var avoidUnpaved = false
    @State private var result: CycleResult?
    @State private var problem: String?
    @State private var planning = false
    @State private var guiding = false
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
        .navigationDestination(isPresented: $guiding) {
            if let result, let to {
                CycleGuideScreen(ride: result, to: to, style: style, avoidUnpaved: avoidUnpaved).environmentObject(model)
            }
        }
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
            if to != nil {
                Button("Start ride") { guiding = true }
                    .accessibilityIdentifier("startRideButton")
            }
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

/// Live guidance for a planned ride (v196): the next turn, spoken, when to push, and a new route after a wrong turn.
struct CycleGuideScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @StateObject private var location = LocationFeed()
    @State private var ride: CycleResult
    let to: PlaceHit
    let style: String
    let avoidUnpaved: Bool

    init(ride: CycleResult, to: PlaceHit, style: String, avoidUnpaved: Bool) {
        _ride = State(initialValue: ride)
        self.to = to
        self.style = style
        self.avoidUnpaved = avoidUnpaved
    }

    @State private var view: DriveGuideView?
    @State private var started = false
    @State private var rerouting = false
    @State private var lastReroute = Date.distantPast
    @State private var problem: String?
    @State private var speak = true
    @State private var speaker = WalkSpeaker()
    @State private var camera: MapCameraPosition = .userLocation(followsHeading: true, fallback: .automatic)
    @State private var following = true
    /// The last course from GPS; nil until the phone has moved.
    @State private var course: Double?

    var body: some View {
            Map(position: $camera) {
                MapPolyline(coordinates: (ride.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                    .stroke(.green, lineWidth: 5)
                    .mapOverlayLevel(level: .aboveLabels)
                Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon))
                UserAnnotation()
            }
            .mapControls { MapCompass() }
            .simultaneousGesture(DragGesture(minimumDistance: 10).onChanged { _ in following = false })
            .safeAreaInset(edge: .top) { card.navBanner() }
            .safeAreaInset(edge: .bottom) {
                NavBar(speak: $speak, following: following, recentre: {
                    following = true
                    if let fix = location.fix { follow(fix) }
                }, muted: { speaker.stop() }) {
                    if let view, view.status != "arrived" { NavArrival(seconds: view.secondsLeft, metres: view.leftM) }
                }
            }
            .toolbar(.hidden, for: .navigationBar)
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

    private func follow(_ fix: LocationFeed.Fix) {
        if let heading = fix.courseDeg { course = heading }
        let route = (ride.path ?? []).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        let facing = course ?? NavCamera.heading(along: route, from: fix) ?? 0
        if following { withAnimation(.linear(duration: 1)) { camera = NavCamera.behind(fix, course: facing, nearest: 350) } }
    }

    @ViewBuilder private var card: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
            } else if location.denied {
                Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services.")
            } else if rerouting {
                Text("Finding a new route...").font(.title3.weight(.semibold))
            } else if let view {
                status(view)
            } else {
                Text("Waiting for your position...")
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
                Button("Route from where I am") { Task { await reroute() } }.buttonStyle(.bordered)
            } else if view.status == "off_route" {
                Text("You are off the route.").font(.title3.weight(.semibold))
            } else if let index = view.nextStep, let steps = ride.steps, steps.indices.contains(index) {
                HStack(spacing: 12) {
                    Image(systemName: DriveStyle.symbol(steps[index])).font(.system(size: 44, weight: .bold)).frame(width: 56)
                    VStack(alignment: .leading) {
                        Text(DriveStyle.distance(view.nextStepM ?? 0)).font(.timeStyle(.largeTitle))
                        Text(steps[index].text).font(.headline)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if view.pushing == true { Label("Push your bike here", systemImage: "figure.walk").font(.headline) }
            if view.status == "poor_signal" {
                Text("Weak position. Waiting for a better one.").font(.footnote)
            }
        }
    }

    private func begin() async {
        guard !started else { return }
        do {
            try await model.cycleGuideStart()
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
            if next.reroute, Date().timeIntervalSince(lastReroute) > 15 { await reroute() }
        } catch { problem = error.localizedDescription }
    }

    /// Plans again from the current position. The old route stays if none is found.
    private func reroute() async {
        guard let fix = location.fix, !rerouting else { return }
        rerouting = true
        defer { rerouting = false }
        lastReroute = Date()
        do {
            let next = try await model.planCycle(CycleRequest(
                from: .init(lat: fix.lat, lon: fix.lon), to: .init(lat: to.lat, lon: to.lon), style: style, avoidUnpaved: avoidUnpaved))
            guard next.found else { return }
            try await model.cycleGuideStart()
            ride = next
            view = nil
            problem = nil
        } catch { problem = error.localizedDescription }
    }
}
