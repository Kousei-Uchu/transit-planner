import MapKit
import SwiftUI

/// One journey: a map of the route over a clear step-by-step card.
struct JourneyView: View {
    let journey: Journey
    let fare: FareEstimate?
    /// Which journey of the latest plan this is, for its live times. Nil for a journey from the several-stops screen.
    let liveIndex: Int?
    /// Walking legs long enough to guide, from the engine; empty without a walking graph (v93).
    @State private var walks: [WalkGuidable.Walk] = []
    @State private var saveResult: String?
    /// v117: the map starts short so the steps are on screen without scrolling; a tap on its corner button makes it tall.
    @State private var mapTall = false
    @State private var fareOpen = false
    @State private var guidedWalk: WalkGuidable.Walk?
    /// The vehicle on each transit leg, refreshed every 30 s while this screen is open (M5a, v108). Only for a journey of the latest plan.
    @State private var vehicles: VehicleSnapshot?
    @State private var vehicleProblem: String?
    @EnvironmentObject private var model: PlannerModel
    private let straight: JourneyGeometry
    /// Routed footpaths, filled in after the screen opens.
    @State private var legPaths: [Int: [Point]] = [:]
    private var geometry: JourneyGeometry { legPaths.isEmpty ? straight : JourneyGeometry(journey: journey, paths: legPaths) }
    @State private var camera: MapCameraPosition

    init(journey: Journey, fare: FareEstimate? = nil, liveIndex: Int? = nil) {
        self.journey = journey
        self.fare = fare
        self.liveIndex = liveIndex
        let g = JourneyGeometry(journey: journey)
        straight = g
        let r = g.region
        _camera = State(initialValue: .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: r.centerLat, longitude: r.centerLon),
            span: MKCoordinateSpan(latitudeDelta: r.latSpan, longitudeDelta: r.lonSpan))))
    }

    /// Re-read from the model, so a refresh while this screen is open shows at once.
    private var live: LiveSummary? { liveIndex.flatMap { model.liveSummary(at: $0) } }

    var body: some View {
        GeometryReader { screen in
            Map(position: $camera) {
                ForEach(geometry.lines) { line in
                    MapPolyline(coordinates: line.coords.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                        .stroke(Color(hex: line.colorHex),
                                style: StrokeStyle(lineWidth: line.isWalk ? 4 : 6, lineCap: .round, lineJoin: .round, dash: line.isWalk ? [2, 7] : []))
                }
                ForEach(vehicles?.markers ?? []) { marker in
                    Annotation(marker.label, coordinate: CLLocationCoordinate2D(latitude: marker.lat, longitude: marker.lon)) {
                        Image(systemName: "location.north.circle.fill")
                            .font(.title2)
                            .rotationEffect(.degrees(marker.bearing ?? 0))
                            .foregroundStyle(Color(hex: RouteStyle.hex(mode: marker.mode, shortName: marker.routeShortName ?? "", routeId: marker.routeId ?? "")), .white)
                            .accessibilityLabel(marker.label)
                    }
                }
                ForEach(geometry.markers) { marker in
                    Annotation(marker.kind == .change ? "" : marker.name,
                               coordinate: CLLocationCoordinate2D(latitude: marker.coord.lat, longitude: marker.coord.lon)) {
                        MarkerDot(kind: marker.kind)
                    }
                }
            }
            .mapStyle(.standard(pointsOfInterest: .excludingAll))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("journeyMap")
            // The steps sit over the bottom of the map (v210). More than half the screen, so a swipe in the middle scrolls them.
            .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 8) {
            Button { withAnimation(.snappy) { mapTall.toggle() } } label: {
                Capsule().fill(.secondary).frame(width: 44, height: 5).frame(maxWidth: .infinity, minHeight: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(mapTall ? "Make the map smaller" : "Make the map bigger")
            .accessibilityIdentifier("mapSizeButton")

            List {
                VStack(alignment: .leading, spacing: 8) {
                    JourneySummary(journey: journey, live: live)
                    if let fare, fare.isPriced {
                        HStack(spacing: 8) {
                            Text(fare.shortText).font(.subheadline).foregroundStyle(.muted)
                            Spacer(minLength: 0)
                            Button(fareOpen ? "Less" : "Fare details") { withAnimation(.snappy) { fareOpen.toggle() } }
                                .font(.footnote.weight(.semibold)).buttonStyle(.borderless).foregroundStyle(Theme.brand)
                                .padding(.horizontal, 6).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                        }
                        if fareOpen { Text(fare.longText).font(.footnote).foregroundStyle(.muted) }
                        if fare.complete, let first = journey.legs.first, let last = journey.legs.last {
                            NavigationLink("Compare with driving") {
                                CompareDriveScreen(fare: fare, from: first.from, to: last.to).environmentObject(model)
                            }
                            .font(.footnote.weight(.semibold)).frame(minHeight: 44)
                            .accessibilityIdentifier("compareDriveLink")
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .card()
                .cardRow()
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(journey.legs.enumerated()), id: \.offset) { index, leg in
                        LegRow(leg: leg, isLast: index == journey.legs.count - 1, live: live?.legs.first { $0.index == index },
                               alertCount: live?.alerts(forLeg: index).count ?? 0)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .card()
                .cardRow()
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("steps")
                if !walks.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(walks.enumerated()), id: \.element.id) { i, walk in
                            if i > 0 { Divider() }
                            Button { guidedWalk = walk } label: {
                                Label("Walk directions, \(Int(walk.distanceM.rounded())) m to \(walk.to.name)", systemImage: "figure.walk")
                                    .font(.subheadline).lineLimit(2).fixedSize(horizontal: false, vertical: true).frame(minHeight: 44, alignment: .leading)
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                    .card()
                    .cardRow(vertical: 2)
                    Text("Uses the walking map on this iPhone. Your position stays here.").font(.footnote).foregroundStyle(.muted).cardRow(vertical: 0)
                }
                if let liveIndex {
                    VehicleNotesSection(index: liveIndex, snapshot: vehicles, problem: vehicleProblem) {
                        vehicles = await model.vehicleSnapshot(index: liveIndex)
                    }
                }
                if let alerts = live?.alertList, !alerts.isEmpty {
                    Section {
                        ForEach(alerts) { alert in AlertRow(alert: alert, legs: journey.legs) }
                    } header: { Text("Service alerts") } footer: { Text("From Transport for NSW.") }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .contentMargins(.top, 0, for: .scrollContent)
            .frame(height: screen.size.height * (mapTall ? 0.25 : 0.55))

            if let liveIndex {
                HStack(spacing: 10) {
                    Button { model.startNavigation(index: liveIndex) } label: {
                        Label(model.isNavigating(index: liveIndex) ? "Resume" : "Start", systemImage: "location.north.line.fill").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .accessibilityIdentifier("followButton")
                    Button {
                        Task { saveResult = await model.saveTrip(index: liveIndex) }
                    } label: {
                        Image(systemName: "bookmark").font(.title3).frame(width: 56, height: 52)
                            .background(Theme.brand.opacity(0.12), in: RoundedRectangle(cornerRadius: Theme.fieldCorner, style: .continuous))
                            .foregroundStyle(Theme.brand)
                    }
                    .accessibilityLabel("Save this trip")
                    .accessibilityIdentifier("saveTripButton")
                }
                .padding(.horizontal, Theme.gutter)
                .padding(.bottom, 6)
            }
            }
            // Carried to the bottom edge, so no strip of map shows under the Start button.
            .background {
                UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24, style: .continuous).fill(Theme.page).ignoresSafeArea(edges: .bottom)
            }
            }
        }
        .task(id: model.walkGraphLoaded) { legPaths = await model.legPaths(for: journey) }
        .task(id: model.planGeneration) { if let liveIndex { walks = await model.walkGuidable(index: liveIndex) } }
        .task(id: model.planGeneration) {
            guard let liveIndex else { return }
            while !Task.isCancelled {
                let load = await model.refreshVehicles(index: liveIndex)
                if Task.isCancelled { return }
                if let snapshot = load.snapshot { vehicles = snapshot }
                vehicleProblem = load.problem
                try? await Task.sleep(nanoseconds: 30_000_000_000)
            }
        }
        // A cover, not a push: End did not close the pushed screen (v214).
        .fullScreenCover(item: $guidedWalk) { walk in
            WalkGuideScreen(walk: walk, journeyIndex: liveIndex ?? 0).environmentObject(model)
        }
        .navigationTitle("Journey")
        .navigationBarTitleDisplayMode(.inline)
        .modifier(NavigationResumeInset())
        .alert("Saved trips", isPresented: Binding(get: { saveResult != nil }, set: { if !$0 { saveResult = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(saveResult ?? "") }
    }
}

struct MarkerDot: View {
    let kind: JourneyGeometry.MarkerKind

    var body: some View {
        switch kind {
        case .start:
            Circle().fill(.green).frame(width: 16, height: 16).overlay(Circle().stroke(.white, lineWidth: 3)).shadow(radius: 2)
        case .end:
            Circle().fill(.red).frame(width: 16, height: 16).overlay(Circle().stroke(.white, lineWidth: 3)).shadow(radius: 2)
        case .change:
            Circle().fill(.white).frame(width: 10, height: 10).overlay(Circle().stroke(.black.opacity(0.6), lineWidth: 2))
        }
    }
}

struct JourneySummary: View {
    let journey: Journey
    var live: LiveSummary?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(Format.clock(journey.departSec)).font(.timeStyle(.title))
                Image(systemName: "arrow.right").font(.body.weight(.bold)).foregroundStyle(.muted).accessibilityHidden(true)
                Text(Format.clock(hasLive ? live!.arriveSec : journey.arriveSec)).font(.timeStyle(.title))
                    .foregroundStyle(hasLive ? LiveColor.of(live?.severity ?? "none") : Color.primary)
                Spacer(minLength: 8)
                Text(Format.duration(journey.durationSec)).font(.system(.headline, design: .rounded).weight(.semibold)).foregroundStyle(.muted)
            }
            .minimumScaleFactor(0.7)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Leave \(Format.clock(journey.departSec)), arrive \(Format.clock(hasLive ? live!.arriveSec : journey.arriveSec)), \(Format.duration(journey.durationSec))")
            JourneyBarView(segments: JourneyBar.segments(for: journey))
            Text(detail).font(.subheadline).foregroundStyle(.muted)
            if let live, hasLive {
                if let note = live.note {
                    StatusPill(text: note, symbol: live.severity == "bad" ? "exclamationmark.circle.fill" : "dot.radiowaves.left.and.right", color: LiveColor.of(live.severity))
                }
                if let problem = live.disruption { StatusPill(text: problem, symbol: "xmark.octagon.fill", color: .red) }
                Text("Live times from Transport for NSW.").font(.footnote).foregroundStyle(.muted)
            } else {
                Text("Times are from the timetable (\(journey.status)), not live.").font(.footnote).foregroundStyle(.muted)
            }
        }
    }

    private var hasLive: Bool { live?.hasLiveData == true }

    private var detail: String {
        let changes = journey.transfers == 0 ? "No changes" : "\(journey.transfers) change\(journey.transfers == 1 ? "" : "s")"
        return "\(changes) · \(Format.duration(journey.walkSec)) walking (\(Int(journey.walkM.rounded())) m)"
    }
}

struct LegRow: View {
    let leg: Leg
    /// The last step draws no line below its dot.
    var isLast = false
    var live: LiveLegSummary?
    /// How many service alerts touch this leg; they are listed in full above the steps.
    var alertCount: Int = 0

    var body: some View {
        switch leg {
        case .walk(let w):
            HStack(alignment: .top, spacing: 12) {
                Rail(color: Color.secondary.opacity(0.45), symbol: "figure.walk", filled: false, isLast: isLast)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Walk to \(w.to.name)").font(.subheadline.weight(.semibold))
                    Text("\(Format.clock(w.departSec)) · about \(Format.duration(w.arriveSec - w.departSec)) · \(Int(w.distanceM.rounded())) m")
                        .font(.subheadline).foregroundStyle(.muted)
                }
                .padding(.bottom, isLast ? 0 : 12)
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
        case .transit(let t):
            HStack(alignment: .top, spacing: 12) {
                Rail(color: Color(hex: RouteStyle.hex(for: t)), symbol: RouteStyle.modeSymbol[t.mode] ?? "circle", filled: true, isLast: isLast)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) { RouteChip(leg: t); Text("\(RouteStyle.modeLabel[t.mode] ?? "") · \(stopsText(t))").font(.footnote).foregroundStyle(.muted).lineLimit(1) }
                    if let live, let note = live.note {
                        Text(note).font(.subheadline.weight(.semibold)).foregroundStyle(noteColor(live, planned: t))
                    }
                    if alertCount > 0 {
                        Label("\(alertCount) service alert\(alertCount == 1 ? "" : "s"), see above", systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote).foregroundStyle(.orange)
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(Format.clock(shownDepart(t))).font(.timeStyle(.headline))
                        Text(t.from.name).font(.subheadline.weight(.semibold))
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(Format.clock(shownArrive(t))).font(.timeStyle(.headline))
                        Text(t.to.name).font(.subheadline.weight(.semibold))
                    }
                }
                .padding(.bottom, isLast ? 0 : 12)
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
        }
    }

    /// Live times when the service is running, the timetable's when it is cancelled or there is no live data.
    private func shownDepart(_ t: TransitLeg) -> Double {
        if let live, !live.cancelled { return live.departSec }
        return t.departSec
    }

    private func shownArrive(_ t: TransitLeg) -> Double {
        if let live, !live.cancelled { return live.arriveSec }
        return t.arriveSec
    }

    private func noteColor(_ live: LiveLegSummary, planned t: TransitLeg) -> Color {
        if live.cancelled { return .red }
        let late = live.departSec - t.departSec
        return late >= 300 ? .orange : late > 30 ? .secondary : .green
    }

    private func stopsText(_ t: TransitLeg) -> String {
        let n = max(t.stops.count - 1, 0)
        return "\(n) stop\(n == 1 ? "" : "s") · \(Format.duration(t.arriveSec - t.departSec))"
    }
}

/// The left edge of a step: a round node with the mode's symbol, and the line down to the next step.
private struct Rail: View {
    let color: Color
    let symbol: String
    /// Filled for a vehicle, an outline for walking.
    let filled: Bool
    let isLast: Bool

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                Circle().fill(filled ? color : Theme.card)
                Circle().strokeBorder(color, lineWidth: 2.5)
                Image(systemName: symbol).font(.caption.weight(.bold)).foregroundStyle(filled ? Color.white : Color.secondary)
            }
            .frame(width: 30, height: 30)
            if !isLast {
                Capsule().fill(color).frame(width: 4).frame(maxHeight: .infinity).padding(.vertical, 3)
            }
        }
        .frame(width: 30)
        .accessibilityHidden(true)
    }
}

/// One service alert: what kind it is, its headline, more text on a tap, and TfNSW's link if it gave one.
struct AlertRow: View {
    let alert: JourneyAlert
    let legs: [Leg]
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(alert.label, systemImage: alert.severity == "bad" ? "xmark.octagon.fill" : "exclamationmark.triangle.fill")
                .font(.subheadline.weight(.semibold)).foregroundStyle(LiveColor.of(alert.severity == "info" ? "none" : alert.severity))
            // Shown as plain text: the feed's words are never read as HTML or Markdown.
            Text(verbatim: alert.header).font(.subheadline)
            if let routes = affected { Text(routes).font(.caption).foregroundStyle(.muted) }
            if let description = alert.description {
                if expanded {
                    Text(verbatim: description).font(.footnote).foregroundStyle(.muted)
                } else {
                    Button("More") { expanded = true }.font(.footnote)
                }
            }
            if let link = alert.link { Link("Details on the web", destination: link).font(.footnote) }
        }
        .padding(.vertical, 2)
    }

    /// Which services of this journey it touches, for example "Affects: T1".
    private var affected: String? {
        let names = alert.legIndexes.compactMap { i -> String? in
            guard legs.indices.contains(i), case .transit(let t) = legs[i] else { return nil }
            return t.routeShortName.isEmpty ? RouteStyle.modeLabel[t.mode] : t.routeShortName
        }
        let unique = names.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        return unique.isEmpty ? nil : "Affects: \(unique.joined(separator: ", "))"
    }
}
