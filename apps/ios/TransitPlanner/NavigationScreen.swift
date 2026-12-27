import MapKit
import SwiftUI

/// The live navigation view (docs/navigation-session.md, M18 step N1): a full-screen map that follows the traveller, a big instruction
/// banner on top, and arrival time, progress and the buttons below. It only shows the session; closing it (the chevron) leaves the
/// session running, and "End" stops it.
struct NavigationScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @ObservedObject var session: NavigationSession
    @State private var camera: MapCameraPosition = .automatic
    @State private var showSteps = false
    @State private var confirmEnd = false

    var body: some View {
        mapView
            .safeAreaInset(edge: .top, spacing: 0) { banner }
            .safeAreaInset(edge: .bottom, spacing: 0) { bottomBar }
            .sheet(isPresented: $showSteps) {
                NavigationStack {
                    FollowView(session: session)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showSteps = false } } }
                }
                .environmentObject(model)
                .presentationDetents([.medium, .large])
            }
            .confirmationDialog("End navigation?", isPresented: $confirmEnd, titleVisibility: .visible) {
                Button("End navigation", role: .destructive) { model.endNavigation() }
            }
            .onAppear {
                session.start()
                camera = startCamera
            }
            .onChange(of: session.pretendPlace) { _, place in
                if session.pretend, let place { withAnimation { camera = Self.camera(over: place) } }
            }
            .onChange(of: session.pretend) { _, on in
                if !on { camera = startCamera }
            }
            // Without `.contain` the identifier is copied onto every element inside, replacing "navBanner", "navHide" and the rest.
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("navScreen")
    }

    // MARK: Map

    private var geometry: JourneyGeometry? { session.journey.map { JourneyGeometry(journey: $0, paths: session.legPaths) } }

    /// Follows the traveller's position and heading; if there is no position yet, shows the whole journey.
    private var startCamera: MapCameraPosition {
        if let g = geometry {
            let r = g.region
            let whole = MapCameraPosition.region(MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: r.centerLat, longitude: r.centerLon),
                span: MKCoordinateSpan(latitudeDelta: r.latSpan, longitudeDelta: r.lonSpan)))
            return .userLocation(followsHeading: true, fallback: whole)
        }
        return .userLocation(followsHeading: true, fallback: .automatic)
    }

    private static func camera(over place: FollowPoints.Item) -> MapCameraPosition {
        .camera(MapCamera(centerCoordinate: CLLocationCoordinate2D(latitude: place.lat, longitude: place.lon), distance: 900))
    }

    private var mapView: some View {
        Map(position: $camera) {
            if let geometry {
                ForEach(geometry.lines) { line in
                    MapPolyline(coordinates: line.coords.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                        .stroke(Color(hex: line.colorHex),
                                style: StrokeStyle(lineWidth: line.isWalk ? 5 : 8, lineCap: .round, lineJoin: .round, dash: line.isWalk ? [2, 7] : []))
                }
                ForEach(geometry.markers) { marker in
                    Annotation(marker.kind == .change ? "" : marker.name,
                               coordinate: CLLocationCoordinate2D(latitude: marker.coord.lat, longitude: marker.coord.lon)) {
                        MarkerDot(kind: marker.kind)
                    }
                }
            }
            if session.pretend, let place = session.pretendPlace {
                Annotation("You (practice)", coordinate: CLLocationCoordinate2D(latitude: place.lat, longitude: place.lon)) {
                    Image(systemName: "person.circle.fill").font(.title).foregroundStyle(.white, Theme.brand)
                }
            } else {
                UserAnnotation()
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .mapControls { MapCompass() }
        .ignoresSafeArea(edges: [])
    }

    // MARK: Banner

    private var toneColor: Color {
        switch FollowStyle.tone(forStage: session.state?.stage, riskLevel: session.state?.risk?.level) {
        case "warn": return .orange
        case "done": return .green
        default: return Theme.brand
        }
    }

    private var banner: some View {
        VStack(spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: FollowStyle.symbol(forStage: session.state?.stage))
                    .font(.title2)
                    .foregroundStyle(toneColor)
                    .frame(width: 48, height: 48)
                    .background(toneColor.opacity(0.14), in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    bannerText
                }
                Spacer(minLength: 0)
            }
            if let replan = session.state?.replan {
                VStack(alignment: .leading, spacing: 8) {
                    Label(replan.text, systemImage: "exclamationmark.triangle.fill").font(.subheadline.weight(.semibold)).foregroundStyle(.red)
                    Button {
                        Task {
                            await model.replan(from: replan.from, readyAtSec: replan.readyAtSec)
                            showSteps = true // the new journeys are picked from the Steps sheet
                        }
                    } label: { Text("Plan another way from \(replan.from.name ?? "here")") }
                        .buttonStyle(PillButtonStyle(minHeight: 44))
                        .disabled(model.lastQuery == nil)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(14)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: Theme.cardCorner, style: .continuous))
        .shadow(color: .black.opacity(0.12), radius: 10, x: 0, y: 4)
        .padding(.horizontal, Theme.gutter)
        .padding(.top, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("navBanner")
    }

    @ViewBuilder private var bannerText: some View {
        if session.journey == nil {
            Text("This plan has changed. Open Steps to pick the journey to follow.")
                .font(.system(.headline, design: .rounded))
        } else if let state = session.state, state.stage == "walking", let walk = session.walkView {
            // Turn by turn while walking: the instruction is the headline, the leg's own line sits under it.
            Text(WalkGuideStyle.headline(walk)).font(.system(.title3, design: .rounded).weight(.bold)).fixedSize(horizontal: false, vertical: true)
            Text("\(WalkGuideStyle.remaining(walk)) \u{00B7} \(state.text)").font(.subheadline).foregroundStyle(.muted)
            if let risk = state.risk {
                Text("\(risk.text) (\(FollowView.slack(risk.slackSec)))").font(.subheadline.weight(.semibold))
                    .foregroundStyle(risk.level == "missed" ? Color.red : risk.level == "tight" ? Color.orange : Color.green)
            }
            if walk.status == "off_route" {
                Button("Find a way back") { Task { await session.rerouteWalk() } }
                    .buttonStyle(PillButtonStyle(minHeight: 44))
                    .accessibilityIdentifier("navWayBack")
            }
        } else if let state = session.state {
            Text(state.text).font(.system(.title3, design: .rounded).weight(.bold)).fixedSize(horizontal: false, vertical: true)
            if let risk = state.risk, state.stage == "waiting" || state.stage == "walking" {
                Text("\(risk.text) (\(FollowView.slack(risk.slackSec)))").font(.subheadline.weight(.semibold))
                    .foregroundStyle(risk.level == "missed" ? Color.red : risk.level == "tight" ? Color.orange : Color.green)
            }
        } else if session.location.denied && !session.pretend {
            Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services, or open Steps and use Practice.")
                .font(.subheadline)
        } else {
            Text(session.location.problem ?? "Waiting for your position\u{2026}").font(.headline).foregroundStyle(.muted)
        }
        if let error = session.error { Text(error).font(.footnote).foregroundStyle(.red) }
    }

    // MARK: Bottom bar

    private var bottomBar: some View {
        VStack(spacing: 10) {
            if let state = session.state {
                HStack(alignment: .firstTextBaseline) {
                    Text(Format.clock(state.etaSec)).font(.timeStyle(.title2))
                    Text("arrive").font(.subheadline).foregroundStyle(.muted)
                    Spacer(minLength: 8)
                    if let left = session.minutesLeft { Text("\(left) min").font(.system(.title3, design: .rounded).weight(.semibold)) }
                }
                .accessibilityElement(children: .combine)
                ProgressView(value: session.progress).tint(Theme.brand)
            }
            HStack(spacing: 10) {
                Button { model.showNavigation = false } label: { Label("Hide", systemImage: "chevron.down") }
                    .accessibilityIdentifier("navHide")
                Button { showSteps = true } label: { Label("Steps", systemImage: "list.bullet") }
                    .accessibilityIdentifier("navSteps")
                Spacer(minLength: 0)
                if session.state?.stage == "arrived" {
                    Button { model.endNavigation() } label: { Label("Done", systemImage: "checkmark") }
                        .buttonStyle(PillButtonStyle(tint: .green, minHeight: 44))
                        .accessibilityIdentifier("navDone")
                } else {
                    Button { confirmEnd = true } label: { Label("End", systemImage: "xmark") }
                        .buttonStyle(PillButtonStyle(tint: .red, minHeight: 44))
                        .accessibilityIdentifier("navEnd")
                }
            }
            .buttonStyle(PillButtonStyle(minHeight: 44))
        }
        .padding(14)
        .background(.regularMaterial)
    }
}

/// Puts the resume bar at the bottom of a screen while a session runs and its own screen is hidden. A bar attached to the home
/// screen alone does not show on the screens pushed on top of it (the journey screen, where Follow and Hide are used).
struct NavigationResumeInset: ViewModifier {
    @EnvironmentObject private var model: PlannerModel

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom) {
            if let session = model.session, !model.showNavigation { NavigationResumeBar(session: session) }
        }
    }
}

/// A slim bar on the home and journey screens while a session runs and its screen is hidden: what to do now, and a way back.
struct NavigationResumeBar: View {
    @EnvironmentObject private var model: PlannerModel
    @ObservedObject var session: NavigationSession

    var body: some View {
        Button { model.showNavigation = true } label: {
            HStack(spacing: 10) {
                Image(systemName: FollowStyle.symbol(forStage: session.state?.stage)).foregroundStyle(.white)
                Text(session.state?.text ?? "Following your journey").font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(2)
                Spacer(minLength: 0)
                if let left = session.minutesLeft { Text("\(left) min").font(.subheadline.weight(.semibold)).foregroundStyle(.white) }
                Image(systemName: "chevron.up").font(.caption.weight(.bold)).foregroundStyle(.white)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .background(Theme.brand, in: RoundedRectangle(cornerRadius: Theme.fieldCorner, style: .continuous))
            .padding(.horizontal, Theme.gutter)
            .padding(.bottom, 6)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Navigation running: \(session.state?.text ?? "following your journey"). Open")
        .accessibilityIdentifier("navResume")
    }
}
