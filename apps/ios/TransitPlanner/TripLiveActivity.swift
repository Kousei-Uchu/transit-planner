import ActivityKit
import Foundation

/// The words and numbers of the Live Activity, worked out from the session. Pure, so it is unit-tested (TripActivityTests).
enum TripActivityContent {
    static func make(state: TrackState?, hasJourney: Bool, progress: Double, minutesLeft: Int?,
                     walking: String? = nil) -> TripActivityAttributes.ContentState {
        func plain(_ symbol: String, _ headline: String, _ tone: String = "ok") -> TripActivityAttributes.ContentState {
            TripActivityAttributes.ContentState(symbol: symbol, headline: headline, detail: nil, eta: nil, minutesLeft: nil, progress: 0, tone: tone)
        }
        guard hasJourney else { return plain("exclamationmark.triangle.fill", "The plan changed. Open the app to pick a journey.", "warn") }
        guard let state else { return plain("location.fill", "Waiting for your position\u{2026}") }
        var detail: String?
        if state.replan != nil {
            detail = "Open the app to plan another way."
        } else if let risk = state.risk, state.stage == "waiting" || state.stage == "walking" {
            detail = risk.text
        }
        let arrived = state.stage == "arrived"
        return TripActivityAttributes.ContentState(
            symbol: FollowStyle.symbol(forStage: state.stage),
            headline: walking ?? state.text,
            detail: detail,
            eta: Format.clock(state.etaSec),
            minutesLeft: arrived ? nil : minutesLeft,
            progress: arrived ? 1 : (progress * 50).rounded() / 50,
            tone: FollowStyle.tone(forStage: state.stage, riskLevel: state.risk?.level))
    }
}

/// Starts, updates and ends the one Live Activity of the navigation session. Everything is done on this iPhone: no server, no push
/// token. If Live Activities are switched off, or iOS refuses one, the session carries on without it.
@MainActor
final class TripLiveActivity {
    private var activity: Activity<TripActivityAttributes>?
    private var last: TripActivityAttributes.ContentState?
    private var lastSent = Date.distantPast
    /// The calls are chained so that they reach the system in the order they were made.
    private var chain: Task<Void, Never>?

    /// The system greys an activity out after this long without an update; unchanged content is re-sent every `refresh` seconds.
    private static let staleAfter: TimeInterval = 180
    private static let refresh: TimeInterval = 60

    private static func content(_ state: TripActivityAttributes.ContentState) -> ActivityContent<TripActivityAttributes.ContentState> {
        ActivityContent(state: state, staleDate: Date().addingTimeInterval(staleAfter))
    }

    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let previous = chain
        chain = Task { @MainActor in
            await previous?.value
            await work()
        }
    }

    /// Removes activities left over from a run of the app that was closed while following.
    static func endLeftovers() async {
        for old in Activity<TripActivityAttributes>.activities {
            await old.end(nil, dismissalPolicy: .immediate)
        }
    }

    /// iOS only starts an activity while the app is in the foreground; the session is started from a tap, so it is.
    func start(destination: String, routes: [String], state: TripActivityAttributes.ContentState) {
        end()
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        do {
            activity = try Activity.request(attributes: TripActivityAttributes(destination: destination, routes: routes),
                                            content: Self.content(state), pushType: nil)
            last = state
            lastSent = Date()
        } catch {
            activity = nil
        }
    }

    func update(_ state: TripActivityAttributes.ContentState) {
        guard let activity, state != last || Date().timeIntervalSince(lastSent) >= Self.refresh else { return }
        last = state
        lastSent = Date()
        enqueue { await activity.update(Self.content(state)) }
    }

    /// With a final state (arrival) it stays on the lock screen for a few minutes; without one it goes at once.
    func end(final state: TripActivityAttributes.ContentState? = nil) {
        guard let activity else { return }
        self.activity = nil
        last = nil
        enqueue {
            if let state {
                await activity.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(240)))
            } else {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }
}
