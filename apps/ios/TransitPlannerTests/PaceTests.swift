import XCTest
@testable import TransitPlanner

final class PaceTests: XCTestCase {
    func testDecodesWhatTheEngineSendsAndKeepsTheLog() throws {
        let json = #"{"n":2,"factor":1.12,"text":"You walk about 12% slower than the standard estimate (from 2 walks).","state":{"version":1,"logRatios":[0.1,0.2]}}"#
        let v = try JSONDecoder().decode(PaceView.self, from: Data(json.utf8))
        XCTAssertEqual(v.n, 2)
        XCTAssertEqual(v.state.logRatios, [0.1, 0.2])
        XCTAssertNil(v.state.modelId)
        // The log goes back to the engine as it came.
        let back = try JSONDecoder().decode(PaceState.self, from: JSONEncoder().encode(v.state))
        XCTAssertEqual(back, v.state)
    }

    func testDecodesAFeedReply() throws {
        let json = #"{"learned":0,"reasons":["The walk was too short to time."],"changed":false,"pace":{"n":0,"factor":1,"text":"No walks learned yet, so walking times are the standard estimate.","state":{"version":1,"logRatios":[]}}}"#
        let r = try JSONDecoder().decode(PaceWatchFed.self, from: Data(json.utf8))
        XCTAssertFalse(r.changed)
        XCTAssertEqual(r.reasons.count, 1)
        let sent = String(decoding: try JSONEncoder().encode(PaceFeedRequest(lat: -33.8, lon: 151.2, accuracyM: 8, nowMs: 1000)), as: UTF8.self)
        XCTAssertTrue(sent.contains("\"nowMs\":1000"))
    }

    func testTheLogIsSavedAndReadBack() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("pace-\(UUID().uuidString)/walk-pace.json")
        XCTAssertNil(PaceStore.load(from: url))
        let state = PaceState(version: 1, logRatios: [0.05, -0.1], modelId: nil)
        XCTAssertTrue(PaceStore.save(state, to: url))
        XCTAssertEqual(PaceStore.load(from: url), state)
        try Data("not json".utf8).write(to: url)
        XCTAssertNil(PaceStore.load(from: url)) // unusable means nothing saved, not a crash
    }

    func testLearningIsOffUntilTurnedOn() {
        UserDefaults.standard.removeObject(forKey: PaceStore.learnKey)
        XCTAssertFalse(PaceStore.learnEnabled)
    }
}
