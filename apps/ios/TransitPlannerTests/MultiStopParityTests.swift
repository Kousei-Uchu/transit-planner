import XCTest
@testable import TransitPlanner

/// The Swift form logic (`MultiStopForm`) is a copy of the shared TypeScript. This runs the same forms through the TypeScript
/// (via the bridge, in JavaScriptCore) and through the Swift copy, and fails if they differ: the copy is kept honest by a test
/// instead of by hand. Forms come from the golden cases named "multi-stop form ...".
final class MultiStopParityTests: XCTestCase {
    func testSwiftFormMatchesTheSharedTypeScript() async throws {
        let bundle = Bundle(for: Self.self)
        let bridge = try EngineBridge(bundle: Bundle(for: EngineBridge.self))
        _ = try await bridge.loadTimetable(Data(contentsOf: try XCTUnwrap(bundle.url(forResource: "fixture-timetable", withExtension: "bin"))))
        let raw = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: try XCTUnwrap(bundle.url(forResource: "cases", withExtension: "json")))) as? [[String: Any]])
        var compared = 0
        for item in raw where item["method"] as? String == "multiStopBuild" {
            let name = item["name"] as? String ?? "?"
            let argsData = try JSONSerialization.data(withJSONObject: item["args"] ?? [:])
            // The await has to happen outside XCTUnwrap: its argument is an autoclosure, which cannot contain async calls.
            let rawReply = await bridge.callRaw("multiStopBuild", json: String(decoding: argsData, as: UTF8.self))
            let reply = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(rawReply.utf8)) as? [String: Any])
            let result = try XCTUnwrap(reply["result"] as? [String: Any], name)
            let draft = try JSONDecoder().decode(TripDraft.self, from: argsData)
            switch MultiStopForm.build(draft) {
            case .failed(let errors):
                XCTAssertEqual(result["ok"] as? Bool, false, name)
                XCTAssertEqual(result["errors"] as? [String], errors, name)
            case .ok(let request):
                XCTAssertEqual(result["ok"] as? Bool, true, name)
                let swift = try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? NSDictionary
                XCTAssertEqual(swift, result["request"] as? NSDictionary, name)
            }
            compared += 1
        }
        XCTAssertGreaterThanOrEqual(compared, 2)
    }
}
