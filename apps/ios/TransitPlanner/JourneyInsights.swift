import Foundation

/// Pure data for the visual pass (docs/ios-native-swiftui.md section 5.5, slice 5). No SwiftUI here, so it is unit-tested
/// without a timetable: the proportional bar on a journey card, the "Fastest" style labels, and the icon for each follow stage.

/// One block of the bar under a journey: a walk, a vehicle, or time spent waiting between them.
struct BarSegment: Hashable, Identifiable {
    enum Kind: Hashable { case walk, transit, wait }
    var id: Int
    var kind: Kind
    /// Share of the bar, 0...1. All segments of a journey add up to 1.
    var fraction: Double
    /// "#RRGGBB": the line colour for a vehicle, the walking grey for a walk, and the same grey (drawn faint) for a wait.
    var colorHex: String
}

enum JourneyBar {
    /// A block is never narrower than this share before the bar is scaled back to 1, so a 1-minute walk is still visible.
    static let minFraction = 0.05
    /// Gaps shorter than this are not drawn: they are rounding between legs, not a wait.
    static let minWaitSec = 60.0

    /// Walks, vehicles and the waits between them, in time order, sized by how long each takes.
    /// Empty for a journey with no legs or no duration.
    static func segments(for journey: Journey) -> [BarSegment] {
        var raw: [(kind: BarSegment.Kind, sec: Double, hex: String)] = []
        var previousEnd: Double?
        for leg in journey.legs {
            if let previousEnd, leg.departSec - previousEnd >= minWaitSec {
                raw.append((.wait, leg.departSec - previousEnd, RouteStyle.walkColor))
            }
            let sec = max(leg.arriveSec - leg.departSec, 0)
            switch leg {
            case .walk: raw.append((.walk, sec, RouteStyle.walkColor))
            case .transit(let t): raw.append((.transit, sec, RouteStyle.hex(for: t)))
            }
            previousEnd = max(previousEnd ?? leg.arriveSec, leg.arriveSec)
        }
        let total = raw.reduce(0) { $0 + $1.sec }
        guard total > 0 else { return [] }
        // Give every block a visible minimum, then scale so the shares add up to 1 again.
        let widened = raw.map { max($0.sec / total, minFraction) }
        let sum = widened.reduce(0, +)
        return raw.enumerated().map { i, r in
            BarSegment(id: i, kind: r.kind, fraction: widened[i] / sum, colorHex: r.hex)
        }
    }
}

enum JourneyBadges {
    /// For each journey, up to two short labels saying what it is best at: "Fastest", "Cheapest", "Fewest changes",
    /// "Least walking". Only given when there is more than one journey and the measure actually differs between them,
    /// so a list of three equal journeys gets no labels. Ties all get the label. `fares` is one per journey or empty;
    /// a journey with no priced part, or one a leg of which could not be priced, does not take part in "Cheapest".
    static func labels(journeys: [Journey], fares: [FareEstimate]) -> [[String]] {
        var out = Array(repeating: [String](), count: journeys.count)
        guard journeys.count > 1 else { return out }

        func award(_ label: String, _ values: [Double?]) {
            let present = values.compactMap { $0 }
            guard present.count > 1, let best = present.min(), let worst = present.max(), best < worst else { return }
            for (i, v) in values.enumerated() where v == best && out[i].count < 2 { out[i].append(label) }
        }

        award("Fastest", journeys.map { $0.durationSec })
        let prices: [Double?] = journeys.indices.map { i in
            guard fares.indices.contains(i), fares[i].isPriced, fares[i].complete else { return nil }
            return fares[i].expectedCents
        }
        award("Cheapest", prices)
        award("Fewest changes", journeys.map { Double($0.transfers) })
        award("Least walking", journeys.map { $0.walkSec })
        return out
    }
}

/// What the follow screen shows for each stage the engine reports.
enum FollowStyle {
    /// An SF Symbol name for a stage ("before", "walking", "waiting", "onboard", "arrived", "off-route", "not-now").
    static func symbol(forStage stage: String?) -> String {
        switch stage {
        case "walking": return "figure.walk"
        case "waiting": return "clock.fill"
        case "onboard": return "tram.fill"
        case "arrived": return "checkmark.circle.fill"
        case "off-route": return "exclamationmark.triangle.fill"
        case "before": return "figure.stand"
        case "not-now": return "calendar"
        default: return "location.fill"
        }
    }

    /// "ok" for a normal stage, "warn" when the person needs to act, "done" once they have arrived. The view maps these to colours.
    static func tone(forStage stage: String?, riskLevel: String?) -> String {
        if stage == "off-route" || riskLevel == "missed" { return "warn" }
        if riskLevel == "tight" { return "warn" }
        if stage == "arrived" { return "done" }
        return "ok"
    }
}
