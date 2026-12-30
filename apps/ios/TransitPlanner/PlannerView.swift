import SwiftUI
import UIKit

struct PlannerView: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var showSettings = false
    @State private var showSaved = false
    @State private var showParty = false
    @State private var planTaps = 0

    var body: some View {
        List {
            switch model.status {
            case .loading:
                loadingCard
            case .failed(let message):
                failedCard(message)
            case .ready:
                readyContent
            }
            if !model.timings.isEmpty {
                Text(model.timings).font(.footnote).foregroundStyle(.muted).cardRow()
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Theme.page)
        .navigationTitle("Transit Planner")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .sensoryFeedback(.impact(weight: .light), trigger: planTaps)
        .refreshable { await model.refreshLive() }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { showSaved = true } label: { Image(systemName: "bookmark") }
                    .accessibilityLabel("Saved trips")
                    .accessibilityIdentifier("savedButton")
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { BoatScreen() } label: { Image(systemName: "sailboat") }
                    .accessibilityLabel("Boat")
                    .accessibilityIdentifier("boatButton")
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { CycleScreen() } label: { Image(systemName: "bicycle") }
                    .accessibilityLabel("Cycle")
                    .accessibilityIdentifier("cycleButton")
            }
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { DriveScreen() } label: { Image(systemName: "car") }
                    .accessibilityLabel("Drive")
                    .accessibilityIdentifier("driveButton")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { showSettings = true } label: { Image(systemName: "gearshape") }
                    .accessibilityLabel("Settings")
                    .accessibilityIdentifier("settingsButton")
            }
        }
        .sheet(isPresented: $showSettings) { SettingsView() }
        .sheet(isPresented: $showSaved) { SavedTripsView() }
        // M18: the live navigation view covers the whole screen; hiding it leaves the session running, with a bar here to get back.
        .fullScreenCover(isPresented: $model.showNavigation) {
            if let session = model.session { NavigationScreen(session: session).environmentObject(model) }
        }
        .modifier(NavigationResumeInset())
        // Live times refresh once a minute while journeys are on screen. Starts again with every new plan.
        .task(id: model.planGeneration) {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                if Task.isCancelled { break }
                await model.refreshLive()
            }
        }
    }

    // MARK: States

    private var loadingCard: some View {
        HStack(spacing: 12) {
            ProgressView()
            VStack(alignment: .leading, spacing: 2) {
                Text("Loading the timetable").font(.headline)
                Text("This happens once, when the app opens.").font(.footnote).foregroundStyle(.muted)
            }
            Spacer(minLength: 0)
        }
        .card()
        .cardRow()
        .accessibilityElement(children: .combine)
    }

    private func failedCard(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Could not start", systemImage: "exclamationmark.triangle.fill").font(.headline).foregroundStyle(.red)
            Text(message).font(.subheadline)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
        .cardRow()
    }

    // MARK: Ready

    @ViewBuilder private var readyContent: some View {
        Picker("Trip", selection: $model.tripMode) {
            Text("One destination").tag(PlannerModel.TripMode.single)
            Text("Several stops").tag(PlannerModel.TripMode.several)
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("tripMode")
        .cardRow()

        searchCard
            // A change to the shared start or leave time makes an earlier several-stops result out of date.
            .onChange(of: model.from) { _, _ in model.multi.clearResult() }
            .onChange(of: model.when) { _, _ in model.multi.clearResult() }
            .cardRow()

        if model.tripMode == .single {
            Button {
                planTaps += 1
                Task { await model.plan() }
            } label: {
                HStack(spacing: 8) {
                    if model.planning { ProgressView().tint(.white); Text("Planning…") } else { Image(systemName: "arrow.triangle.turn.up.right.diamond.fill"); Text("Plan journey") }
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(model.from == nil || model.to == nil || model.planning)
            .accessibilityIdentifier("planButton")
            .cardRow()
        }
        if model.tripMode == .several { MultiStopSections(model: model.multi) }
        if model.tripMode == .single, let message = model.message {
            StatusPill(text: message, symbol: "info.circle.fill", color: .orange).cardRow()
                .accessibilityIdentifier("planMessage")
        }
        if model.tripMode == .single, model.journeys.isEmpty, model.message == nil, !model.planning { emptyState.cardRow(vertical: 24) }
        if model.tripMode == .single, !model.journeys.isEmpty, let note = model.savedNote {
            StatusPill(text: note, symbol: "bookmark.fill", color: Theme.brand).cardRow()
        }
        if model.tripMode == .single, !model.journeys.isEmpty { journeyCards }
    }

    /// From and To joined by a line, the swap button, then when and what fare.
    private var searchCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 0) {
                    PlaceField(title: "From", selection: $model.from, symbol: "circle.fill", tint: .green)
                    if model.tripMode == .single {
                        Rectangle().fill(Color.primary.opacity(0.08)).frame(height: 1).padding(.leading, 34).padding(.vertical, 4)
                        PlaceField(title: "To", selection: $model.to, symbol: "mappin", tint: .red)
                    }
                }
                if model.tripMode == .single {
                    Button { model.swapPlaces() } label: {
                        Image(systemName: "arrow.up.arrow.down")
                            .font(.body.weight(.semibold))
                            .frame(width: 40, height: 40)
                            .background(Theme.brand.opacity(0.12), in: Circle())
                    }
                    .buttonStyle(.borderless)
                    .padding(.top, 14)
                    .disabled(model.from == nil && model.to == nil)
                    .accessibilityLabel("Swap From and To")
                    .accessibilityIdentifier("swapButton")
                }
            }
            Divider()
            HStack(spacing: 10) {
                Image(systemName: "clock").foregroundStyle(.muted).accessibilityHidden(true)
                DatePicker("Leave", selection: $model.when).labelsHidden()
                Spacer(minLength: 0)
                Button("Now") { model.when = Date() }
                    .buttonStyle(PillButtonStyle())
                    .accessibilityLabel("Leave now")
            }
            Button { showParty = true } label: {
                HStack(spacing: 10) {
                    Image(systemName: model.partySize > 1 ? "person.2.fill" : "person.fill").foregroundStyle(.muted).accessibilityHidden(true)
                    Text("Who").foregroundStyle(.muted)
                    Spacer(minLength: 0)
                    Text(model.partySummary).foregroundStyle(Theme.brand).lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(Theme.brand).accessibilityHidden(true)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Who is travelling: \(model.partySummary)")
            .accessibilityIdentifier("partyButton")
            .sheet(isPresented: $showParty) { PartySheet().environmentObject(model).presentationDetents([.medium, .large]) }
        }
        .card()
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            ZStack {
                Circle().fill(Theme.brand.opacity(0.12)).frame(width: 84, height: 84)
                Image(systemName: "tram.fill").font(.system(size: 36)).foregroundStyle(Theme.brand)
            }
            .accessibilityHidden(true)
            Text("Where to?").font(.system(.title2, design: .rounded).weight(.bold))
            Text("Type a station, stop or wharf in From and To, then tap Plan journey.")
                .font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("emptyState")
    }

    /// One card per journey, so each is a separate rounded block with its own tap target.
    @ViewBuilder private var journeyCards: some View {
        let badges = JourneyBadges.labels(journeys: model.journeys, fares: model.fares)
        SectionLabel(text: "Journeys").cardRow(vertical: 2)
        ForEach(Array(model.journeys.enumerated()), id: \.offset) { index, journey in
            let fare = model.fares.indices.contains(index) ? model.fares[index] : nil
            NavigationLink { JourneyView(journey: journey, fare: fare, liveIndex: index) } label: {
                JourneyRow(journey: journey, fare: fare, live: model.liveSummary(at: index), badges: badges[index])
            }
            .accessibilityIdentifier("journeyCard-\(index)")
            .listRowBackground(CardBackground().padding(.vertical, 4))
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 12))
        }
        LiveStatusLine().font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)
    }
}

/// One line under the journey list saying whether the times are live.
struct LiveStatusLine: View {
    @EnvironmentObject private var model: PlannerModel

    var body: some View {
        switch model.liveState {
        case .off:
            Text(model.hasKey ? "Times are from the timetable." : "Times are from the timetable. Add your Transport for NSW key in Settings (the gear) for live delays.")
        case .loading:
            Text("Getting live times…")
        case .updated(let date, let problem):
            Text("Live times from Transport for NSW, updated \(date.formatted(date: .omitted, time: .standard)).\(problem.map { " " + $0 } ?? "")")
        case .failed(let message):
            Text("Showing timetable times. \(message)")
        }
    }
}

/// A text field that searches places as you type; picking one fills the field.
struct PlaceField: View {
    let title: String
    @Binding var selection: PlaceHit?
    /// A leading coloured dot (the planner's From and To). Nil for plain fields such as the several-stops rows.
    var symbol: String?
    var tint: Color = .accentColor
    @EnvironmentObject private var model: PlannerModel
    @State private var text = ""
    @State private var hits: [PlaceHit] = []
    /// Addresses, places and contacts, found a moment after typing stops so Apple Maps is not asked on every key (v117).
    @State private var moreHits: [PlaceHit] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                if let symbol { FieldDot(symbol: symbol, color: tint) }
                TextField(title, text: $text)
                    .font(symbol == nil ? .body : .system(.body, design: .rounded).weight(.medium))
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .accessibilityIdentifier("field-\(title)")
                    .onChange(of: text) { _, newValue in
                        if newValue != selection?.name { selection = nil }
                        if selection != nil { moreHits = [] }
                        Task { hits = selection == nil ? await model.search(newValue) : [] }
                    }
                    .task(id: text) {
                        guard selection == nil else { return }
                        try? await Task.sleep(nanoseconds: 400_000_000)
                        if Task.isCancelled { return }
                        let found = await model.searchBeyondStops(text, stops: hits)
                        if !Task.isCancelled, selection == nil { moreHits = found }
                    }
                if !text.isEmpty {
                    Button { text = ""; selection = nil; hits = []; moreHits = [] } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.muted).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Clear \(title)")
                }
            }
            ForEach(hits + moreHits) { hit in
                Button {
                    selection = hit
                    text = hit.name
                    hits = []
                    moreHits = []
                } label: {
                    HStack(spacing: 8) {
                        // Modes as small symbols, one per kind, so "Central" reads as a train, bus and light rail stop at a glance.
                        ForEach(hit.modes, id: \.self) { mode in
                            Image(systemName: RouteStyle.modeSymbol[mode] ?? "mappin.circle").font(.caption).foregroundStyle(Color(hex: RouteStyle.modeColor[mode] ?? RouteStyle.walkColor))
                        }
                        if hit.kind != .stop { Image(systemName: hit.kind.symbol).font(.caption).foregroundStyle(.muted) }
                        VStack(alignment: .leading, spacing: 0) {
                            Text(hit.name).font(.subheadline).lineLimit(1)
                            if let detail = hit.detail { Text(detail).font(.caption).foregroundStyle(.muted).lineLimit(1) }
                        }
                    }
                    .frame(minHeight: 36, alignment: .leading)
                }
                .buttonStyle(.borderless)
                .accessibilityIdentifier("suggestion")
                .padding(.vertical, 2)
                .padding(.leading, symbol == nil ? 0 : 34)
            }
        }
        // A swap (or any change made from outside) shows in the text. When the selection is cleared from outside, clear the text
        // too; typing also clears the selection, but by then the text no longer matches the old name, so it is left alone.
        .onChange(of: selection) { old, new in
            if let new, new.name != text { text = new.name }
            else if new == nil, let old, old.name == text { text = "" }
        }
    }
}

struct JourneyRow: View {
    let journey: Journey
    var fare: FareEstimate?
    var live: LiveSummary?
    /// "Fastest", "Cheapest" and so on (JourneyBadges). Empty when there is nothing to say.
    var badges: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Format.clock(journey.departSec)).font(.timeStyle(.title3))
                Image(systemName: "arrow.right").font(.caption.weight(.bold)).foregroundStyle(.muted).accessibilityHidden(true)
                Text(Format.clock(liveArrive)).font(.timeStyle(.title3))
                    .foregroundStyle(live?.hasLiveData == true ? LiveColor.of(live?.severity ?? "none") : Color.primary)
                Spacer(minLength: 8)
                Text(Format.duration(journey.durationSec)).font(.system(.headline, design: .rounded).weight(.semibold)).foregroundStyle(.muted)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Leave \(Format.clock(journey.departSec)), arrive \(Format.clock(liveArrive)), \(Format.duration(journey.durationSec))")
            HStack(spacing: 6) {
                if transitLegs.isEmpty {
                    Label("Walk", systemImage: "figure.walk").font(.caption).foregroundStyle(.muted)
                } else {
                    ForEach(Array(transitLegs.enumerated()), id: \.offset) { _, leg in RouteChip(leg: leg) }
                }
                Spacer(minLength: 0)
                if let fare, fare.isPriced { Text(fare.display + (fare.complete ? "" : " + unpriced")).font(.subheadline.weight(.semibold)) }
                else if let fare, !fare.complete { Text("Fare not estimated").font(.caption).foregroundStyle(.muted) }
            }
            JourneyBarView(segments: JourneyBar.segments(for: journey))
            // v117: the detail line and the badges share one row (they were two), so each result is a line shorter.
            HStack(spacing: 6) {
                Text(detail).font(.footnote).foregroundStyle(.muted).lineLimit(1)
                Spacer(minLength: 0)
                ForEach(badges, id: \.self) { BadgeView(text: $0) }
            }
            if let live, live.hasLiveData, let note = live.note {
                StatusPill(text: note, symbol: live.severity == "bad" ? "exclamationmark.circle.fill" : "dot.radiowaves.left.and.right", color: LiveColor.of(live.severity))
            }
            if let live, let alertNote = live.alertNote {
                StatusPill(text: alertNote, symbol: "exclamationmark.triangle.fill",
                           color: LiveColor.of(live.alertSeverity == "info" ? "none" : live.alertSeverity ?? "none"))
            }
            if let fare, fare.isPriced, fare.airportFeeCents > 0 {
                Text("Plus airport fee").font(.footnote).foregroundStyle(.muted)
            }
        }
        .padding(.vertical, 2)
    }

    /// The live arrival time when there is live data, otherwise the timetable's.
    private var liveArrive: Double {
        if let live, live.hasLiveData { return live.arriveSec }
        return journey.arriveSec
    }

    private var transitLegs: [TransitLeg] {
        journey.legs.compactMap { (leg: Leg) -> TransitLeg? in if case .transit(let t) = leg { return t } else { return nil } }
    }

    private var detail: String {
        let changes = journey.transfers == 0 ? "No changes" : "\(journey.transfers) change\(journey.transfers == 1 ? "" : "s")"
        return "\(changes) · \(Format.duration(journey.walkSec)) walking"
    }
}

/// Colours for live notes: plain information, a warning, a problem.
enum LiveColor {
    static func of(_ severity: String) -> Color {
        switch severity {
        case "bad": return .red
        case "warn": return .orange
        case "info": return .green
        default: return .secondary
        }
    }
}
