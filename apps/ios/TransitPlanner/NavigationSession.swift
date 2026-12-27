import Combine
import SwiftUI

/// A journey being followed (docs/navigation-session.md, M18 step N1). It belongs to the app, not to a screen, so closing or minimising
/// the navigation screen does not stop it: the position keeps coming (with the location background mode), the engine is asked where the
/// traveller is, and the answer is always the latest. It also drives the Dynamic Island and lock screen (`TripLiveActivity`, step N2).
///
/// The position stays on this iPhone: it goes to the engine running inside the app and nowhere else.
@MainActor
final class NavigationSession: ObservableObject {
    unowned let model: PlannerModel
    let location = LocationFeed()

    /// Which journey of which plan. A replan makes a new plan; the person then picks a journey from it.
    @Published private(set) var index: Int
    @Published private(set) var generation: Int
    @Published private(set) var state: TrackState?
    @Published private(set) var error: String?
    // Practice mode (was "Test without travelling").
    @Published var pretend = false
    @Published var pretendPlace: FollowPoints.Item?
    @Published var pretendTime = Date()
    /// Turn-by-turn for the walking leg being walked, and the footpaths drawn on the map.
    @Published private(set) var walkView: WalkGuideView?
    @Published private(set) var legPaths: [Int: [Point]] = [:]
    private var guideLeg: Int?
    private var guiding = false
    private let walkClock = Date()

    private var loop: Task<Void, Never>?
    private var watchers: [AnyCancellable] = []
    private var running = false
    private let liveActivity = TripLiveActivity()

    init(model: PlannerModel, index: Int, generation: Int) {
        self.model = model
        self.index = index
        self.generation = generation
    }

    /// True while the journey on screen is still the one from the latest plan.
    var current: Bool { generation == model.planGeneration }
    var journey: Journey? { current && model.journeys.indices.contains(index) ? model.journeys[index] : nil }

    /// 0 to 1 between the planned departure and arrival, by the clock the engine used.
    var progress: Double {
        guard let journey, let state else { return 0 }
        let span = journey.arriveSec - journey.departSec
        return span > 0 ? min(max((state.clockSec - journey.departSec) / span, 0), 1) : 0
    }

    var minutesLeft: Int? {
        state.map { max(0, Int(((($0.etaSec - $0.clockSec) / 60)).rounded(.up))) }
    }

    func start() {
        guard !running else { return }
        running = true
        location.start(background: true)
        UIApplication.shared.isIdleTimerDisabled = true // keep the screen on while following, and so the phone does not sleep mid-navigation
        startLiveActivity()
        loadWalkPaths()
        watchers = [
            location.$fix.dropFirst().sink { [weak self] fix in
                guard let self else { return }
                Task {
                    await self.update()
                    // Only the real device position teaches the pace; the pretend position and time never do.
                    if !self.pretend, let fix { await self.model.paceFeed(fix) }
                }
            },
            $pretendPlace.dropFirst().sink { [weak self] _ in Task { await self?.update() } },
            $pretendTime.dropFirst().sink { [weak self] _ in Task { await self?.update() } },
            $pretend.dropFirst().sink { [weak self] _ in Task { await self?.update() } },
        ]
        loop = Task { [weak self] in
            guard let self else { return }
            await model.paceWatchStart(index: index)
            // Every 5 s by the clock; live times once a minute (the list's own refresh stops while a session runs).
            var ticks = 0
            while !Task.isCancelled {
                await update()
                if ticks % 12 == 11, current { await model.refreshLive() }
                ticks += 1
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    func end() {
        loop?.cancel()
        loop = nil
        watchers = []
        location.stop()
        liveActivity.end()
        UIApplication.shared.isIdleTimerDisabled = false
        running = false
        Task { await model.paceWatchStop() }
    }

    /// After a replan: follow journey `index` of the new plan.
    func choose(index: Int) {
        self.index = index
        generation = model.planGeneration
        state = nil
        forgetGuide()
        loadWalkPaths()
        startLiveActivity() // the destination chips belong to the journey, so a new journey gets a new activity
        Task {
            await model.paceWatchStart(index: index)
            await update()
        }
    }

    private var activityContent: TripActivityAttributes.ContentState {
        TripActivityContent.make(state: state, hasJourney: journey != nil, progress: progress, minutesLeft: minutesLeft,
                                 walking: state?.stage == "walking" ? walkView.map(WalkGuideStyle.headline) : nil)
    }

    private func loadWalkPaths() {
        legPaths = [:]
        guard let journey else { return }
        Task { legPaths = await model.legPaths(for: journey) }
    }

    /// Another screen started its own walk guide, or the journey changed.
    func forgetGuide() {
        guideLeg = nil
        walkView = nil
    }

    /// Feeds the engine's walk guide while on a walking leg long enough to guide. Only while the navigation view is up: hidden,
    /// the "Walk directions" screen may be using the one guide the engine has.
    private func guideWalk() async {
        guard !guiding else { return }
        guiding = true
        defer { guiding = false }
        guard model.showNavigation, state?.stage == "walking", let leg = state?.legIndex, let journey,
              journey.legs.indices.contains(leg), case .walk(let walk) = journey.legs[leg], walk.distanceM >= 60,
              model.walkGraphLoaded else { walkView = nil; return }
        let position: (lat: Double, lon: Double, accuracy: Double)
        if pretend, let place = pretendPlace {
            position = (place.lat, place.lon, 5)
        } else if !pretend, let fix = location.fix {
            position = (fix.lat, fix.lon, fix.accuracyM)
        } else {
            return
        }
        do {
            if guideLeg != leg {
                _ = try await model.startSessionGuide(WalkGuideStartRequest(
                    from: Point(lat: walk.from.lat, lon: walk.from.lon, name: nil), to: Point(lat: walk.to.lat, lon: walk.to.lon, name: nil),
                    preset: "standard", speedMps: nil))
                guideLeg = leg
            }
            walkView = try await model.walkGuideStep(WalkGuideFix(lat: position.lat, lon: position.lon, accuracyM: position.accuracy,
                                                                  tSec: Date().timeIntervalSince(walkClock)))
        } catch {
            walkView = nil // no footpath route: the leg's own line is shown instead
        }
    }

    func rerouteWalk() async {
        guard let fix = location.fix, let r = try? await model.walkGuideReroute(lat: fix.lat, lon: fix.lon), r.rerouted else { return }
        walkView = nil
        await guideWalk()
    }

    private func startLiveActivity() {
        let routes = journey?.legs.compactMap { leg -> String? in
            if case .transit(let ride) = leg { return ride.routeShortName }
            return nil
        } ?? []
        liveActivity.start(destination: model.lastQuery?.destination.name ?? "Your destination", routes: routes, state: activityContent)
    }

    /// Arrival ends the activity (it stays a few minutes); so does a clock hours past the journey ("not-now").
    private func pushLiveActivity() {
        if state?.stage == "arrived" {
            liveActivity.end(final: activityContent)
        } else if let state, let journey, state.stage == "not-now", state.clockSec > journey.arriveSec {
            liveActivity.end()
        } else {
            liveActivity.update(activityContent)
        }
    }

    func update() async {
        guard journey != nil else { pushLiveActivity(); return }
        let pretendSec: Double? = pretend ? FollowView.pretendClock(pretendTime) : nil
        guard let request = FollowPoints.request(index: index, fix: location.fix, pretend: pretend ? pretendPlace : nil, pretendSec: pretendSec, now: Date()) else { return }
        do {
            let next = try await model.track(request)
            guard running else { return } // ended while the engine was answering
            state = next
            error = nil
            await guideWalk()
            guard running else { return }
            pushLiveActivity()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
