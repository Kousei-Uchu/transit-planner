import SwiftUI

/// The places along a journey, for the "Test without travelling" controls (the web app's journeyPlaces). Pure data, tested.
enum FollowPoints {
    struct Item: Hashable, Identifiable {
        var name: String
        var lat: Double
        var lon: Double
        var id: String { "\(name)@\(lat),\(lon)" }
    }

    static func places(_ journey: Journey) -> [Item] {
        var out: [Item] = []
        for leg in journey.legs {
            let p = leg.fromPlace
            out.append(Item(name: p.name, lat: p.lat, lon: p.lon))
        }
        if let last = journey.legs.last { out.append(Item(name: last.toPlace.name, lat: last.toPlace.lat, lon: last.toPlace.lon)) }
        // Neighbouring legs share a place; list it once.
        return out.reduce(into: [Item]()) { if $0.last != $1 { $0.append($1) } }
    }

    /// What to ask the engine: the device position and clock, or the pretend ones.
    static func request(index: Int, fix: LocationFeed.Fix?, pretend: Item?, pretendSec: Double?, now: Date) -> TrackRequest? {
        if let pretend {
            return TrackRequest(index: index, lat: pretend.lat, lon: pretend.lon, accuracyM: 10, nowMs: pretendSec == nil ? now.timeIntervalSince1970 * 1000 : nil, timeSec: pretendSec)
        }
        guard let fix else { return nil }
        return TrackRequest(index: index, lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM, nowMs: pretendSec == nil ? now.timeIntervalSince1970 * 1000 : nil, timeSec: pretendSec)
    }
}

extension Leg {
    var fromPlace: Place { switch self { case .walk(let l): return l.from; case .transit(let l): return l.from } }
    var toPlace: Place { switch self { case .walk(let l): return l.to; case .transit(let l): return l.to } }
}

/// The steps and practice sheet of a navigation session: what to do now in words, the connection, a way to plan again when the journey
/// can no longer be followed, and "Practice" (the old "Test without travelling") for trying each step at a desk.
/// The live view is `NavigationScreen`; this is one tap away from it ("Steps").
struct FollowView: View {
    @EnvironmentObject private var model: PlannerModel
    @ObservedObject var session: NavigationSession
    @State private var replanning = false

    private var state: TrackState? { session.state }

    var body: some View {
        List {
            if let journey = session.journey {
                banner(journey).card().cardRow()
                if let replan = state?.replan { replanSection(replan) }
                SectionLabel(text: "Practice").cardRow(vertical: 2)
                pretendControls(journey).card().cardRow()
            } else {
                chooseSection
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Theme.page)
        .navigationTitle("Steps")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func banner(_ journey: Journey) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: FollowStyle.symbol(forStage: state?.stage))
                .font(.title2)
                .foregroundStyle(toneColor)
                .frame(width: 48, height: 48)
                .background(toneColor.opacity(0.14), in: Circle())
                .accessibilityHidden(true)
            bannerText(journey)
            Spacer(minLength: 0)
        }
    }

    private var toneColor: Color {
        switch FollowStyle.tone(forStage: state?.stage, riskLevel: state?.risk?.level) {
        case "warn": return .orange
        case "done": return .green
        default: return .accentColor
        }
    }

    @ViewBuilder private func bannerText(_ journey: Journey) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let state {
                Text(state.text).font(.system(.title3, design: .rounded).weight(.semibold))
                if let risk = state.risk, state.stage == "waiting" || state.stage == "walking" {
                    Text("\(risk.text) (\(Self.slack(risk.slackSec)))").font(.subheadline.weight(.semibold)).foregroundStyle(riskColor(risk.level))
                }
                Text("Arriving \(Format.clock(state.etaSec))\(model.liveSummary(at: session.index)?.hasLiveData == true ? ", with live times" : ", by the timetable")")
                    .font(.subheadline).foregroundStyle(.muted)
                if session.pretend { Text("Pretend clock \(Format.clock(state.clockSec)).").font(.caption).foregroundStyle(.orange) }
            } else if session.location.denied && !session.pretend {
                Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services, or use Practice below.")
            } else {
                Text(session.location.problem ?? "Waiting for your position\u{2026}").foregroundStyle(.muted)
            }
            if let error = session.error { Text(error).font(.footnote).foregroundStyle(.red) }
            Text("\(Format.clock(journey.departSec)) \u{2192} \(Format.clock(journey.arriveSec)) planned. Your position stays on this iPhone.")
                .font(.caption).foregroundStyle(.muted)
        }
    }

    @ViewBuilder private func replanSection(_ replan: TrackReplan) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(replan.text, systemImage: "exclamationmark.triangle.fill").font(.subheadline.weight(.semibold)).foregroundStyle(.red)
            Button {
                Task {
                    replanning = true
                    await model.replan(from: replan.from, readyAtSec: replan.readyAtSec)
                    replanning = false
                }
            } label: { Text(replanning ? "Looking\u{2026}" : "Plan another way from \(replan.from.name ?? "here")") }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(replanning || model.lastQuery == nil)
        }
        .card()
        .cardRow()
        Text("Nothing changes until you pick one of the new journeys.").font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)
    }

    /// After a replan: the new journeys, to pick the one to follow.
    @ViewBuilder private var chooseSection: some View {
        SectionLabel(text: "Pick a journey to follow").cardRow(vertical: 2)
        if model.journeys.isEmpty {
            Text(model.message ?? "No other way found.").frame(maxWidth: .infinity, alignment: .leading).card().cardRow()
        } else {
            ForEach(Array(model.journeys.enumerated()), id: \.offset) { i, j in
                Button { session.choose(index: i) } label: {
                    JourneyRow(journey: j, fare: model.fares.indices.contains(i) ? model.fares[i] : nil, live: model.liveSummary(at: i))
                }
                .buttonStyle(.plain)
                .listRowBackground(CardBackground().padding(.vertical, 4))
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
            }
        }
    }

    private func pretendControls(_ journey: Journey) -> some View {
        VStack(alignment: .leading, spacing: 12) { pretendFields(journey) }
    }

    @ViewBuilder private func pretendFields(_ journey: Journey) -> some View {
        Toggle("Pretend position and time", isOn: $session.pretend).tint(Theme.brand)
        if session.pretend {
            Picker("Position", selection: $session.pretendPlace) {
                Text("My real position").tag(FollowPoints.Item?.none)
                ForEach(FollowPoints.places(journey)) { p in Text(p.name).tag(FollowPoints.Item?.some(p)) }
            }
            DatePicker("Time", selection: $session.pretendTime, displayedComponents: [.hourAndMinute])
            Text("For trying each step at a desk. Walking pace is not learned from pretend positions.").font(.caption).foregroundStyle(.muted)
        }
    }

    /// The pretend time as seconds since midnight of the plan date. A time before 4 am counts as after that midnight, so a
    /// late-evening trip can be tried past 12. Assumes the plan is for today, which is what following is for.
    static func pretendClock(_ time: Date) -> Double {
        let sec = Format.engineTime(time).sec
        return sec < 4 * 3600 ? sec + 86_400 : sec
    }

    static func slack(_ sec: Double) -> String {
        let m = Int((abs(sec) / 60).rounded())
        return sec < 0 ? "\(m) min short" : "\(m) min to spare"
    }

    private func riskColor(_ level: String) -> Color {
        switch level { case "missed": return .red; case "tight": return .orange; default: return .green }
    }
}
