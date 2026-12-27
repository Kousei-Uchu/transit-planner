import XCTest
@testable import TransitPlanner

/// The Swift form logic must say the same things as the web app's (`packages/app-core/test/multiStop.test.ts`).
/// These need no engine and no timetable: results are decoded from small JSON written here.
final class MultiStopFormTests: XCTestCase {
    private func hm(_ h: Int, _ m: Int = 0) -> Double { Double(h * 3600 + m * 60) }

    private func place(_ name: String, _ lon: Double = 151) -> PlaceHit {
        PlaceHit(name: name, lat: -33.8, lon: lon, modes: ["rail"], stopCount: 1)
    }

    private func stop(_ id: String, _ p: PlaceHit?, stay: String = "", by: String = "", from: String = "") -> StopDraft {
        StopDraft(id: id, place: p, stayMin: stay, arriveBy: by, openFrom: from)
    }

    private func draft(_ stops: [StopDraft], origin: PlaceHit? = nil, leaveAt: String = "09:00",
                       end: TripEnd = .last, best: Bool = false) -> TripDraft {
        TripDraft(origin: origin ?? place("Start"), date: "2026-12-08", leaveAt: leaveAt, stops: stops, end: end, bestOrder: best)
    }

    private func request(_ result: BuildResult, file: StaticString = #filePath, line: UInt = #line) throws -> MultiStopRequest {
        guard case .ok(let r) = result else { XCTFail("expected a request", file: file, line: line); throw CancellationError() }
        return r
    }

    private func errors(_ result: BuildResult, file: StaticString = #filePath, line: UInt = #line) throws -> [String] {
        guard case .failed(let e) = result else { XCTFail("expected errors", file: file, line: line); throw CancellationError() }
        return e
    }

    // MARK: parsing

    func testStayBlankIsZeroAndWholeMinutesAreAccepted() {
        XCTAssertEqual(MultiStopForm.parseStayMin(""), 0)
        XCTAssertEqual(MultiStopForm.parseStayMin(" 30 "), 30)
        XCTAssertEqual(MultiStopForm.parseStayMin("1440"), 1440)
    }

    func testStayRejectsAnythingElse() {
        for bad in ["1.5", "-5", "abc", "1441", "12345"] { XCTAssertNil(MultiStopForm.parseStayMin(bad), bad) }
    }

    // MARK: building the request

    func testBuildsAFixedOrderRequestByDefault() throws {
        let r = try request(MultiStopForm.build(draft([
            stop("a", place("Library"), stay: "30", by: "09:45"),
            stop("b", place("Clinic"), from: "10:00"),
        ])))
        XCTAssertEqual(r.order, "fixed")
        XCTAssertNil(r.exactUpTo)
        XCTAssertEqual(r.departAt, hm(9))
        XCTAssertEqual(r.stops[0].name, "Library")
        XCTAssertEqual(r.stops[0].dwellSec, 1800)
        XCTAssertEqual(r.stops[0].arriveBySec, hm(9, 45))
        XCTAssertNil(r.stops[0].notBeforeSec)
        XCTAssertEqual(r.stops[1].dwellSec, 0)
        XCTAssertEqual(r.stops[1].notBeforeSec, hm(10))
        XCTAssertNil(r.stops[1].arriveBySec)
        if case .some(.last) = r.end {} else { XCTFail("end should be last") }
    }

    func testFreeOrderWithTheExactLimitOnlyWhenAsked() throws {
        let r = try request(MultiStopForm.build(draft([stop("a", place("A")), stop("b", place("B"))], end: .origin, best: true)))
        XCTAssertEqual(r.order, "free")
        XCTAssertEqual(r.exactUpTo, MultiStopLimits.exactUpToDefault)
        if case .some(.origin) = r.end {} else { XCTFail("end should be origin") }
    }

    func testRequestEncodesToTheBridgeJSON() throws {
        let r = try request(MultiStopForm.build(draft([stop("a", place("Library"), stay: "30", by: "09:45")])))
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: JSONEncoder().encode(r)) as? [String: Any])
        XCTAssertEqual(json["order"] as? String, "fixed")
        XCTAssertEqual(json["end"] as? String, "last")
        XCTAssertEqual(json["date"] as? String, "2026-12-08")
        let stops = try XCTUnwrap(json["stops"] as? [[String: Any]])
        XCTAssertEqual(stops[0]["dwellSec"] as? Double, 1800)
        XCTAssertNil(stops[0]["notBeforeSec"], "unset times must be left out, not sent as null")
    }

    func testListsEveryProblemInFormOrderAndBuildsNothing() throws {
        let e = try errors(MultiStopForm.build(TripDraft(
            origin: nil, date: "2026-12-08", leaveAt: "",
            stops: [
                stop("a", nil),
                stop("b", place("Clinic"), stay: "x", by: "25:00", from: "9am"),
            ])))
        XCTAssertEqual(e, [
            "Choose where you start.",
            "Enter the time you leave as HH:MM.",
            "Choose a place for stop 1.",
            "The stay at Clinic must be a whole number of minutes, 0 to 1440.",
            "The arrive-by time for Clinic must be HH:MM.",
            "The \"not before\" time for Clinic must be HH:MM.",
        ])
    }

    func testRefusesADeadlineBeforeTheLeaveTime() throws {
        let e = try errors(MultiStopForm.build(draft([stop("a", place("Library"), by: "08:30")])))
        XCTAssertEqual(e, ["Library: arrive-by 08:30 is before you leave at 09:00."])
    }

    func testRefusesADeadlineBeforeTheStopOpens() throws {
        let e = try errors(MultiStopForm.build(draft([stop("a", place("Clinic"), by: "09:30", from: "10:00")])))
        XCTAssertEqual(e, ["Clinic: arrive-by 09:30 is before \"not before\" 10:00, so it can never be met."])
    }

    func testNeedsAtLeastOneStopAndCapsTheCount() throws {
        XCTAssertEqual(try errors(MultiStopForm.build(draft([]))), ["Add at least one stop."])
        let many = (0...MultiStopLimits.maxFormStops).map { stop("s\($0)", place("P\($0)")) }
        XCTAssertTrue(try errors(MultiStopForm.build(draft(many))).contains("Use at most 25 stops."))
    }

    func testAcceptsASingleDigitHour() throws {
        let r = try request(MultiStopForm.build(draft([stop("a", place("A"))], leaveAt: "9:05")))
        XCTAssertEqual(r.departAt, hm(9, 5))
    }

    // MARK: describing problems and hops

    func testHasASentenceForEveryProblemKind() throws {
        let stops = [StopRequest(name: "Library", lat: 0, lon: 0), StopRequest(name: "Clinic", lat: 0, lon: 0)]
        func p(_ json: String) throws -> MultiStopProblem { try JSONDecoder().decode(MultiStopProblem.self, from: Data(json.utf8)) }
        XCTAssertEqual(MultiStopForm.describe(try p(#"{"kind":"deadline","stopIndex":1,"arriveBySec":32400,"arriveSec":33300}"#), stops: stops),
                       "You would reach Clinic at 09:15, which is after your arrive-by time of 09:00. Leave earlier, or change the deadline or the stops before it.")
        XCTAssertEqual(MultiStopForm.describe(try p(#"{"kind":"unreachable","stopIndex":0}"#), stops: stops),
                       "No way was found to get to Library from the previous place.")
        XCTAssertEqual(MultiStopForm.describe(try p(#"{"kind":"too-many-stops","max":25}"#), stops: stops), "That is too many stops. The most is 25.")
        for kind in ["no-stops", "bad-pins", "end-unreachable", "no-order-works", "budget"] {
            XCTAssertFalse(MultiStopForm.describe(try p(#"{"kind":"\#(kind)"}"#), stops: stops).isEmpty, kind)
        }
    }

    private func journey(departSec: Double, arriveSec: Double, transfers: Int = 0, transit: Bool = false, legs: Bool = true) throws -> Journey {
        let place = #"{"name":"X","lat":0,"lon":0}"#
        let walk = #"{"kind":"walk","from":\#(place),"to":\#(place),"departSec":\#(departSec),"arriveSec":\#(arriveSec),"distanceM":100,"estimate":{"distanceM":100,"optimisticSec":60,"expectedSec":60,"conservativeSec":60,"confidence":1},"status":"predicted"}"#
        let ride = #"{"kind":"transit","routeId":"r","routeShortName":"T1","mode":"rail","tripId":"t","patternIndex":0,"from":\#(place),"to":\#(place),"departSec":\#(departSec),"arriveSec":\#(arriveSec),"stops":[\#(place),\#(place)],"status":"scheduled"}"#
        let list = !legs ? "" : (transit ? ride : walk)
        let json = #"{"legs":[\#(list)],"departSec":\#(departSec),"arriveSec":\#(arriveSec),"durationSec":\#(arriveSec - departSec),"transfers":\#(transfers),"walkSec":0,"walkM":0,"arrivalRange":{"optimisticSec":\#(arriveSec),"expectedSec":\#(arriveSec),"conservativeSec":\#(arriveSec)},"status":"scheduled"}"#
        return try JSONDecoder().decode(Journey.self, from: Data(json.utf8))
    }

    func testDescribesHopsWithNoLegsWalkingOnlyAndTransit() throws {
        XCTAssertEqual(MultiStopForm.hopText(try journey(departSec: 0, arriveSec: 0, legs: false)), "Already there")
        XCTAssertEqual(MultiStopForm.hopText(try journey(departSec: 32400, arriveSec: 32760)), "Walk 6 min")
        XCTAssertEqual(MultiStopForm.hopText(try journey(departSec: 29520, arriveSec: 30960, transfers: 1, transit: true)), "Leave 08:12, 24 min, 1 change")
        XCTAssertEqual(MultiStopForm.hopText(try journey(departSec: 29520, arriveSec: 30960, transit: true)), "Leave 08:12, 24 min, no changes")
    }

    func testClockAndDurationMatchTheWebApp() {
        XCTAssertEqual(MultiStopForm.clock(32400), "09:00")
        XCTAssertEqual(MultiStopForm.clock(87_000), "00:10 +1")
        XCTAssertEqual(MultiStopForm.duration(7200), "2 h 00 min")
        XCTAssertEqual(MultiStopForm.duration(1500), "25 min")
        XCTAssertEqual(MultiStopForm.clockText(34_500), "09:35")
    }

    // MARK: showing a result

    private func result(order: [Int], savedSec: Double? = nil, given: Bool = false, method: String = "fixed") throws -> MultiStopResult {
        func visit(_ index: Int, arrive: Double, wait: Double, dwell: Double, depart: Double, by: Double?) -> String {
            let place = #"{"name":"X","lat":0,"lon":0}"#
            let walk = #"{"kind":"walk","from":\#(place),"to":\#(place),"departSec":\#(arrive - 600),"arriveSec":\#(arrive),"distanceM":100,"estimate":{"distanceM":100,"optimisticSec":60,"expectedSec":60,"conservativeSec":60,"confidence":1},"status":"predicted"}"#
            let hop = #"{"legs":[\#(walk)],"departSec":\#(arrive - 600),"arriveSec":\#(arrive),"durationSec":600,"transfers":0,"walkSec":600,"walkM":100,"arrivalRange":{"optimisticSec":\#(arrive),"expectedSec":\#(arrive),"conservativeSec":\#(arrive)},"status":"predicted"}"#
            let byJSON = by.map { #","arriveBySec":\#($0)"# } ?? ""
            return #"{"stopIndex":\#(index),"stop":{"name":"Stop\#(index + 1)","lat":0,"lon":0\#(byJSON)},"journey":\#(hop),"searchDate":"2026-12-08","arriveSec":\#(arrive),"waitSec":\#(wait),"dwellSec":\#(dwell),"departSec":\#(depart)}"#
        }
        let first = visit(order[0], arrive: 32400, wait: 0, dwell: 1800, depart: 34200, by: 32400)
        let second = visit(order[1], arrive: 35400, wait: 600, dwell: 0, depart: 36000, by: nil)
        let saved = savedSec.map { #","savedSec":\#($0)"# } ?? ""
        let givenPlan = given ? #","given":{"order":[0,1],"visits":[],"startSec":32400,"finishSec":40000,"durationSec":7600}"# : ""
        let json = #"{"ok":true,"method":"\#(method)","plan":{"order":[\#(order[0]),\#(order[1])],"visits":[\#(first),\#(second)],"startSec":32400,"finishSec":36000,"durationSec":3600},"searches":3,"budgetExhausted":false,"ms":12\#(saved)\#(givenPlan)}"#
        return try JSONDecoder().decode(MultiStopResult.self, from: Data(json.utf8))
    }

    func testShowsTheStayTheDeadlineTheWaitAndTheFinish() throws {
        let req = try request(MultiStopForm.build(draft([stop("a", place("Library"), stay: "30", by: "09:00"), stop("b", place("Clinic"))])))
        let view = try XCTUnwrap(MultiStopForm.view(try result(order: [0, 1]), for: req))
        XCTAssertEqual(view.finish, "Done at 10:00 (1 h 00 min from 09:00)")
        XCTAssertEqual(view.orderNote, "Visiting the stops in your order.")
        XCTAssertEqual(view.saving, "")
        XCTAssertEqual(view.rows.count, 2)
        XCTAssertEqual(view.rows[0].title, "Stop1")
        XCTAssertEqual(view.rows[0].arrive, "Arrive 09:00")
        XCTAssertEqual(view.rows[0].stay, "Stay 30 min, leave 09:30")
        XCTAssertEqual(view.rows[0].deadline, "Arrive-by 09:00 met")
        XCTAssertEqual(view.rows[1].wait, "Wait 10 min until 10:00")
        XCTAssertEqual(view.rows[1].stay, "Leave 10:00")
        XCTAssertEqual(view.rows[1].deadline, "")
    }

    func testBestOrderSaysHowMuchSoonerAndHowItWasChecked() throws {
        let req = try request(MultiStopForm.build(draft([stop("a", place("A")), stop("b", place("B"))], best: true)))
        let exact = try XCTUnwrap(MultiStopForm.view(try result(order: [1, 0], savedSec: 7200, method: "exact"), for: req))
        XCTAssertEqual(exact.orderNote, "Best order (checked every order): Stop2, then Stop1.")
        XCTAssertEqual(exact.saving, "This order finishes 2 h 00 min sooner than your order.")
        let heuristic = try XCTUnwrap(MultiStopForm.view(try result(order: [0, 1], given: true, method: "heuristic"), for: req))
        XCTAssertTrue(heuristic.orderNote.contains("tried many orders, not every one"))
        XCTAssertEqual(heuristic.saving, "Your order is already the quickest found, so nothing was moved.")
    }

    func testAddsAFinalRowWhenTheTripReturnsToTheStart() throws {
        let req = try request(MultiStopForm.build(draft([stop("a", place("A")), stop("b", place("B"))], end: .origin)))
        var res = try result(order: [0, 1])
        res.plan?.endJourney = try journey(departSec: 36600, arriveSec: 37200)
        let view = try XCTUnwrap(MultiStopForm.view(res, for: req))
        XCTAssertEqual(view.rows.count, 3)
        XCTAssertEqual(view.rows[2].title, "Start")
        XCTAssertEqual(view.rows[2].arrive, "Arrive 10:20")
    }

    func testAResultWithNoPlanGivesNoView() throws {
        let req = try request(MultiStopForm.build(draft([stop("a", place("A"))])))
        let json = #"{"ok":false,"method":"fixed","problem":{"kind":"budget"},"searches":0,"budgetExhausted":true,"ms":1}"#
        let res = try JSONDecoder().decode(MultiStopResult.self, from: Data(json.utf8))
        XCTAssertNil(MultiStopForm.view(res, for: req))
    }
}
