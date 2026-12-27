import XCTest
@testable import TransitPlanner

final class SavedTripsTests: XCTestCase {
    func testJSONValueRoundTripsAnythingUnchanged() throws {
        let json = #"{"version":1,"trips":[{"id":"a","n":1.5,"ok":true,"none":null,"list":[1,"x"]}]}"#
        let v = try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
        let back = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(v))
        XCTAssertEqual(v, back)
    }

    func testDecodesWhatTheEngineSendsForTheList() throws {
        let json = #"{"state":{"version":1,"trips":[]},"rows":[{"id":"a","name":"Work","line":"08:12 to 08:51, direct: T1","plannedDate":"2026-12-10","origin":"Central","destination":"Parramatta","trip":{"id":"a"}}],"saved":true}"#
        let l = try JSONDecoder().decode(SavedList.self, from: Data(json.utf8))
        XCTAssertEqual(l.rows.first?.name, "Work")
        XCTAssertEqual(l.saved, true)
        XCTAssertNil(l.reason)
        XCTAssertEqual(try JSONDecoder().decode(SavedMatch.self, from: Data(#"{"index":null}"#.utf8)).index, nil)
        XCTAssertEqual(try JSONDecoder().decode(SavedMatch.self, from: Data(#"{"index":2}"#.utf8)).index, 2)
    }

    func testReplanWhenEncodes() throws {
        XCTAssertTrue(String(decoding: try JSONEncoder().encode(ReplanWhen.sameTime), as: UTF8.self).contains("\"kind\":\"same-time\""))
        let at = ReplanWhen(kind: "at", date: "2026-12-14", departAt: 3600)
        XCTAssertTrue(String(decoding: try JSONEncoder().encode(at), as: UTF8.self).contains("\"departAt\":3600"))
    }

    func testTheListIsSavedAndReadBack() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("saved-\(UUID().uuidString)/saved-trips.json")
        XCTAssertNil(SavedTripsStore.load(from: url))
        let state = JSONValue.object(["version": .number(1), "trips": .array([])])
        XCTAssertTrue(SavedTripsStore.save(state, to: url))
        XCTAssertEqual(SavedTripsStore.load(from: url), state)
        try Data("nope".utf8).write(to: url)
        XCTAssertNil(SavedTripsStore.load(from: url))
    }
}
