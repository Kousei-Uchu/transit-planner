import Foundation

/// Form logic for the multi-stop screen (docs/multi-stop.md section 8). A line-for-line port of
/// `packages/app-core/src/multiStop.ts`, which the web app uses, so both apps accept the same input and say the same
/// things. Pure functions: nothing here plans anything, `EngineBridge.planMultiStop` does that.
///
/// Decisions this follows (docs/open-questions.md, Q29 to Q31):
/// - The order is as typed unless the person switches on "best order" (Q29).
/// - A stop can have a stay time and a "must arrive by" time, so "be at X by 9:00, stay 30 minutes, then get to Y
///   as soon as possible" is one list of two stops.
/// - Exact best-order search is limited to a few stops until it has been timed on an iPhone 11 (Q31).
enum MultiStopLimits {
    /// Exact best-order search is used up to this many stops (Q31; 4 stops took 1.8 s, 5 took 5.8 s in the v63 timings).
    static let exactUpToDefault = 4
    /// The most stops the form accepts. The engine's own limit is 25.
    static let maxFormStops = 25
    /// The longest stay the form accepts, in minutes (one day).
    static let maxStayMin = 1440
}

/// One row of the form. Times are held as typed ("HH:MM") and the stay as whole minutes; blank means "not set".
struct StopDraft: Identifiable, Equatable, Decodable {
    var id: String
    var place: PlaceHit?
    /// Minutes to spend there. Blank means 0.
    var stayMin = ""
    /// Must be reached by this clock time. Blank means no deadline.
    var arriveBy = ""
    /// Not ready, or not open, before this clock time. Blank means no limit.
    var openFrom = ""
}

/// Where the trip ends: at the last stop, or back where it started.
enum TripEnd: String, CaseIterable, Equatable, Decodable {
    case last, origin
}

struct TripDraft: Decodable {
    var origin: PlaceHit?
    /// YYYY-MM-DD, Sydney local date.
    var date: String
    /// HH:MM leave time.
    var leaveAt: String
    var stops: [StopDraft]
    var end: TripEnd = .last
    /// Off by default: stops never move unless the person asks (Q29).
    var bestOrder = false
}

enum BuildResult {
    case ok(MultiStopRequest)
    case failed([String])
}

/// One row of the result: a stop, or the final hop to the end place.
struct PlanRow: Identifiable {
    var id: Int
    var title: String
    var hop: String
    /// "Arrive 08:40".
    var arrive: String
    /// "Wait 12 min until 09:00" when the stop was not ready; empty otherwise.
    var wait: String
    /// "Stay 30 min, leave 09:30" or "Leave 08:40" for no stay.
    var stay: String
    /// "Arrive-by 09:00 met" when there was an arrive-by time.
    var deadline: String
    /// How to get there, for the journey screen.
    var journey: Journey
}

struct PlanView {
    /// "Done at 11:05 (2 h 20 min from 08:45)".
    var finish: String
    var rows: [PlanRow]
    /// "Visiting the stops in your order." or "Best order (...): ...".
    var orderNote: String
    /// "This order finishes 12 min sooner than your order." when best order beat the typed order; otherwise a short reason.
    var saving: String
}

enum MultiStopForm {
    // MARK: Text helpers (the same wording as the web app's formatClock and formatDuration)

    private static func pad(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }

    /// "09:05", with " +1" after midnight of the query date.
    static func clock(_ seconds: Double) -> String {
        let minutes = ((Int((seconds / 60).rounded()) % 1440) + 1440) % 1440
        return "\(pad(minutes / 60)):\(pad(minutes % 60))\(seconds >= 86_400 ? " +1" : "")"
    }

    /// "12 min", or "1 h 05 min".
    static func duration(_ seconds: Double) -> String {
        let m = max(0, Int((seconds / 60).rounded()))
        return m < 60 ? "\(m) min" : "\(m / 60) h \(pad(m % 60)) min"
    }

    /// "HH:MM" for seconds since midnight (whole minutes).
    static func clockText(_ seconds: Double) -> String {
        let minutes = Int((seconds / 60).rounded())
        return "\(pad((minutes / 60) % 24)):\(pad(minutes % 60))"
    }

    // MARK: Parsing

    private enum Typed {
        case blank
        case valid(Double)
        case invalid
    }

    private static func isDigits(_ s: Substring) -> Bool {
        !s.isEmpty && s.allSatisfy { $0.isASCII && $0.isNumber }
    }

    /// Seconds since midnight from a typed HH:MM (a one or two digit hour, a two digit minute).
    private static func typedClock(_ text: String) -> Typed {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return .blank }
        let parts = t.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, isDigits(parts[0]), isDigits(parts[1]),
              parts[0].count <= 2, parts[1].count == 2,
              let h = Int(parts[0]), let m = Int(parts[1]), h <= 23, m <= 59 else { return .invalid }
        return .valid(Double(h * 3600 + m * 60))
    }

    /// Whole minutes from a typed value. Blank is 0. Returns nil for anything that is not a whole number in range.
    static func parseStayMin(_ text: String) -> Int? {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return 0 }
        guard isDigits(Substring(t)), t.count <= 4, let n = Int(t), n <= MultiStopLimits.maxStayMin else { return nil }
        return n
    }

    /// Name used in messages for the stop at `index` (0-based): its place name, or "stop 3".
    static func stopLabel(_ stops: [StopDraft], _ index: Int) -> String {
        stops.indices.contains(index) ? (stops[index].place?.name ?? "stop \(index + 1)") : "stop \(index + 1)"
    }

    private static func isDate(_ text: String) -> Bool {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        return parts.count == 3 && parts[0].count == 4 && parts[1].count == 2 && parts[2].count == 2 && parts.allSatisfy(isDigits)
    }

    // MARK: Building the request

    /// Check the form and build the planner's request. Every problem found is listed, in the order the person sees the
    /// form, so they can fix them in one go. Nothing is guessed: a deadline earlier than the leave time is an error,
    /// not "tomorrow".
    static func build(_ draft: TripDraft) -> BuildResult {
        var errors: [String] = []
        if draft.origin == nil { errors.append("Choose where you start.") }
        var leaveSec: Double?
        switch typedClock(draft.leaveAt) {
        case .valid(let v): leaveSec = v
        case .blank, .invalid: errors.append("Enter the time you leave as HH:MM.")
        }
        if !isDate(draft.date) { errors.append("Choose a date.") }
        if draft.stops.isEmpty { errors.append("Add at least one stop.") }
        if draft.stops.count > MultiStopLimits.maxFormStops { errors.append("Use at most \(MultiStopLimits.maxFormStops) stops.") }

        var stops: [StopRequest] = []
        for (i, s) in draft.stops.enumerated() {
            let label = stopLabel(draft.stops, i)
            guard let place = s.place else { errors.append("Choose a place for stop \(i + 1)."); continue }
            let stay = parseStayMin(s.stayMin)
            if stay == nil { errors.append("The stay at \(label) must be a whole number of minutes, 0 to \(MultiStopLimits.maxStayMin).") }
            var by: Double?
            switch typedClock(s.arriveBy) {
            case .valid(let v): by = v
            case .invalid: errors.append("The arrive-by time for \(label) must be HH:MM.")
            case .blank: break
            }
            var from: Double?
            switch typedClock(s.openFrom) {
            case .valid(let v): from = v
            case .invalid: errors.append("The \"not before\" time for \(label) must be HH:MM.")
            case .blank: break
            }
            if let leaveSec, let by, by < leaveSec {
                errors.append("\(label): arrive-by \(s.arriveBy.trimmingCharacters(in: .whitespaces)) is before you leave at \(draft.leaveAt.trimmingCharacters(in: .whitespaces)).")
            }
            if let by, let from, by < from {
                errors.append("\(label): arrive-by \(s.arriveBy.trimmingCharacters(in: .whitespaces)) is before \"not before\" \(s.openFrom.trimmingCharacters(in: .whitespaces)), so it can never be met.")
            }
            stops.append(StopRequest(name: place.name, lat: place.lat, lon: place.lon,
                                     dwellSec: Double((stay ?? 0) * 60), notBeforeSec: from, arriveBySec: by))
        }

        guard errors.isEmpty, let origin = draft.origin, let leave = leaveSec else { return .failed(errors) }
        let request = MultiStopRequest(
            origin: Point(lat: origin.lat, lon: origin.lon, name: origin.name),
            date: draft.date,
            departAt: leave,
            stops: stops,
            order: draft.bestOrder ? "free" : "fixed",
            end: draft.end == .origin ? .origin : .last,
            exactUpTo: draft.bestOrder ? MultiStopLimits.exactUpToDefault : nil)
        return .ok(request)
    }

    // MARK: Showing the result

    /// A plain sentence for a planner problem, naming the stop by its place name.
    static func describe(_ problem: MultiStopProblem, stops: [StopRequest]) -> String {
        func name(_ i: Int?) -> String {
            guard let i, stops.indices.contains(i), let n = stops[i].name else { return "stop \((i ?? 0) + 1)" }
            return n
        }
        switch problem.kind {
        case "no-stops": return "Add at least one stop."
        case "too-many-stops": return "That is too many stops. The most is \(problem.max ?? MultiStopLimits.maxFormStops)."
        case "bad-pins": return "Only one stop can be first and only one can be last."
        case "unreachable": return "No way was found to get to \(name(problem.stopIndex)) from the previous place."
        case "end-unreachable": return "No way was found to get to the end of the trip from the last stop."
        case "deadline":
            return "You would reach \(name(problem.stopIndex)) at \(clock(problem.arriveSec ?? 0)), which is after your arrive-by time of \(clock(problem.arriveBySec ?? 0)). Leave earlier, or change the deadline or the stops before it."
        case "no-order-works": return "No order of these stops meets every arrive-by time. Leave earlier or relax a deadline."
        case "budget": return "The search was stopped for taking too long before it found a complete plan. Try fewer stops."
        default: return "The planner could not make a plan (\(problem.kind))."
        }
    }

    /// "Already there", "Walk 6 min", or "Leave 08:12, 24 min, 1 change".
    static func hopText(_ journey: Journey) -> String {
        if journey.legs.isEmpty { return "Already there" }
        let hasTransit = journey.legs.contains { if case .transit = $0 { return true } else { return false } }
        if !hasTransit { return "Walk \(duration(journey.durationSec))" }
        let changes = journey.transfers == 0 ? "no changes" : "\(journey.transfers) change\(journey.transfers == 1 ? "" : "s")"
        return "Leave \(clock(journey.departSec)), \(duration(journey.durationSec)), \(changes)"
    }

    private static func rows(of plan: MultiStopPlan, endName: String?) -> [PlanRow] {
        var rows: [PlanRow] = plan.visits.enumerated().map { i, v in
            PlanRow(
                id: i,
                title: v.stop.name ?? "Stop \(v.stopIndex + 1)",
                hop: hopText(v.journey),
                arrive: "Arrive \(clock(v.arriveSec))",
                wait: v.waitSec > 0 ? "Wait \(duration(v.waitSec)) until \(clock(v.arriveSec + v.waitSec))" : "",
                stay: v.dwellSec > 0 ? "Stay \(duration(v.dwellSec)), leave \(clock(v.departSec))" : "Leave \(clock(v.departSec))",
                deadline: v.stop.arriveBySec.map { "Arrive-by \(clock($0)) met" } ?? "",
                journey: v.journey)
        }
        if let end = plan.endJourney {
            rows.append(PlanRow(id: rows.count, title: endName ?? "End", hop: hopText(end), arrive: "Arrive \(clock(end.arriveSec))",
                                wait: "", stay: "", deadline: "", journey: end))
        }
        return rows
    }

    /// Turn a successful result into rows to show. Returns nil when the result has no plan (see `describe`).
    static func view(_ result: MultiStopResult, for request: MultiStopRequest) -> PlanView? {
        guard result.ok, let plan = result.plan else { return nil }
        var endName: String?
        if case .some(.origin) = request.end { endName = request.origin.name ?? "Start" }
        let finish = "Done at \(clock(plan.finishSec)) (\(duration(plan.durationSec)) from \(clock(plan.startSec)))"
        var orderNote = "Visiting the stops in your order."
        var saving = ""
        if request.order == "free" {
            let method = result.method == "exact" ? "checked every order" : "tried many orders, not every one"
            let names = plan.order.map { i in plan.visits.first { $0.stopIndex == i }?.stop.name ?? "stop \(i + 1)" }.joined(separator: ", then ")
            orderNote = "Best order (\(method)): \(names)."
            if let saved = result.savedSec, saved > 0 {
                saving = "This order finishes \(duration(saved)) sooner than your order."
            } else if result.given != nil {
                saving = "Your order is already the quickest found, so nothing was moved."
            } else {
                saving = "Your order does not work with the arrive-by times, so it is not compared."
            }
        }
        if result.budgetExhausted { orderNote += " The search stopped early, so a better order may exist." }
        return PlanView(finish: finish, rows: rows(of: plan, endName: endName), orderNote: orderNote, saving: saving)
    }
}
