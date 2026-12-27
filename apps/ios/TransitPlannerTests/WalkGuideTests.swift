import XCTest
@testable import TransitPlanner

final class WalkGuideTests: XCTestCase {
    private func view(_ json: String) throws -> WalkGuideView {
        try JSONDecoder().decode(WalkGuideView.self, from: Data(json.utf8))
    }

    func testDecodesAnOnRouteView() throws {
        let v = try view(#"{"status":"on_route","leftM":812.5,"totalM":895,"fraction":0.09,"next":{"text":"Turn right at the corner","distanceM":380,"stage":"early"},"keepGoing":null,"note":null,"prompt":null,"speech":null,"duck":false,"offerReroute":false}"#)
        XCTAssertEqual(WalkGuideStyle.headline(v), "Turn right at the corner")
        XCTAssertEqual(WalkGuideStyle.remaining(v), "813 m left")
        XCTAssertEqual(WalkGuideStyle.symbol(forStatus: v.status), "figure.walk")
    }

    func testArrivedAndOffRoute() throws {
        let arrived = try view(#"{"status":"arrived","leftM":0,"totalM":895,"fraction":1,"next":null,"keepGoing":null,"note":null,"prompt":null,"speech":"You have arrived.","duck":false,"offerReroute":false}"#)
        XCTAssertEqual(WalkGuideStyle.headline(arrived), "You have arrived.")
        let off = try view(#"{"status":"off_route","leftM":1500,"totalM":895,"fraction":0.2,"next":null,"keepGoing":null,"note":"You are off the walk.","prompt":null,"speech":null,"duck":false,"offerReroute":true}"#)
        XCTAssertEqual(WalkGuideStyle.headline(off), "You are off the walk.")
        XCTAssertTrue(off.offerReroute)
        XCTAssertEqual(WalkGuideStyle.remaining(off), "1.5 km left")
    }

    func testDecodesNextWalkAndTestStep() throws {
        let none = try JSONDecoder().decode(WalkGuideNextWalk.self, from: Data(#"{"next":null}"#.utf8))
        XCTAssertNil(none.next)
        let some = try JSONDecoder().decode(WalkGuideNextWalk.self, from: Data(#"{"next":{"legIndex":4,"distanceM":220,"from":{"name":"A","lat":-33.8,"lon":151.2},"to":{"name":"B","lat":-33.81,"lon":151.21}}}"#.utf8))
        XCTAssertEqual(some.next?.legIndex, 4)
        let json = try JSONEncoder().encode(WalkGuideTestRequest(fraction: 0.5, offsetM: 90, accuracyM: 5, tSec: 10))
        XCTAssertTrue(String(decoding: json, as: UTF8.self).contains("\"offsetM\":90"))
    }

    func testDecodesStartAndReroute() throws {
        let s = try JSONDecoder().decode(WalkGuideStarted.self, from: Data(#"{"path":[{"lat":-33.88,"lon":151.2}],"totalM":895,"steps":3}"#.utf8))
        XCTAssertEqual(s.steps, 3)
        let r = try JSONDecoder().decode(WalkGuideReroute.self, from: Data(#"{"rerouted":false,"reason":"No footpath route from here."}"#.utf8))
        XCTAssertFalse(r.rerouted)
    }
}
