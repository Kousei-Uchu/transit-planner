import Foundation

/// State for the "Several stops" screen. Mirrors `apps/web/src/components/MultiStopPanel.tsx`:
/// - Planning runs only when the button is pressed, because a best-order search can take seconds.
/// - Any change to the form removes the old result, and a result that arrives after a change is dropped.
/// - The order is as typed unless "Find the best order" is on (Q29).
@MainActor
final class MultiStopModel: ObservableObject {
    struct Shown {
        var view: PlanView?
        var problem: String?
        var ms: Double
        var method: String
        var searches: Int
    }

    @Published var stops: [StopDraft] = [StopDraft(id: "s1")] { didSet { clearResult() } }
    @Published var end: TripEnd = .last { didSet { clearResult() } }
    @Published var bestOrder = false { didSet { clearResult() } }
    @Published private(set) var errors: [String] = []
    @Published private(set) var busy = false
    @Published private(set) var shown: Shown?

    private var nextId = 2
    private var ticket = 0
    private let run: (MultiStopRequest) async throws -> MultiStopResult

    /// `run` plans a request (in the app, `PlannerModel.runMultiStop`).
    init(run: @escaping (MultiStopRequest) async throws -> MultiStopResult) {
        self.run = run
    }

    /// Removes the result, and makes any plan still running be ignored when it finishes.
    func clearResult() {
        ticket += 1
        shown = nil
        errors = []
        busy = false
    }

    func addStop() {
        guard stops.count < MultiStopLimits.maxFormStops else { return }
        stops.append(StopDraft(id: "s\(nextId)"))
        nextId += 1
    }

    func removeStop(id: String) {
        guard stops.count > 1 else { return }
        stops.removeAll { $0.id == id }
    }

    func moveStop(id: String, by step: Int) {
        guard let from = stops.firstIndex(where: { $0.id == id }) else { return }
        let to = from + step
        guard stops.indices.contains(to) else { return }
        stops.swapAt(from, to)
    }

    /// Plans from the shared start place and leave time on the planner screen.
    func plan(origin: PlaceHit?, when: Date) async {
        let (date, sec) = Format.engineTime(when)
        let draft = TripDraft(origin: origin, date: date, leaveAt: MultiStopForm.clockText(sec),
                              stops: stops, end: end, bestOrder: bestOrder)
        switch MultiStopForm.build(draft) {
        case .failed(let messages):
            errors = messages
            shown = nil
        case .ok(let request):
            errors = []
            shown = nil
            ticket += 1
            let mine = ticket
            busy = true
            do {
                let result = try await run(request)
                guard mine == ticket else { return }
                let base = (ms: result.ms, method: result.method, searches: result.searches)
                if let view = MultiStopForm.view(result, for: request) {
                    shown = Shown(view: view, problem: nil, ms: base.ms, method: base.method, searches: base.searches)
                } else {
                    let text = result.problem.map { MultiStopForm.describe($0, stops: request.stops) } ?? "No plan was found."
                    shown = Shown(view: nil, problem: text, ms: base.ms, method: base.method, searches: base.searches)
                }
            } catch {
                guard mine == ticket else { return }
                errors = [error.localizedDescription]
            }
            if mine == ticket { busy = false }
        }
    }
}
