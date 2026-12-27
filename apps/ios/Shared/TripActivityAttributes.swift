import ActivityKit
import Foundation

/// What the Live Activity shows (M18 step N2, docs/navigation-session.md section 3). This file is in both the app and the widget extension.
struct TripActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// SF Symbol for the stage.
        var symbol: String
        var headline: String
        var detail: String?
        /// Arrival as the app writes it ("17:42"), Sydney time. Nil until there is a position.
        var eta: String?
        var minutesLeft: Int?
        /// 0 to 1, in steps of 0.02 so that small movements do not cause an update.
        var progress: Double
        /// "ok", "warn" or "done", as FollowStyle.tone gives it.
        var tone: String
    }

    var destination: String
    /// Route names of the journey in order, for example ["T1", "389"].
    var routes: [String]
}
