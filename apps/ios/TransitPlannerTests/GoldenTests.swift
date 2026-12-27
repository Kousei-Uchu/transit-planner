import XCTest
@testable import TransitPlanner

/// Replays the golden cases (packages/bridge/golden/v1, docs/ios-native-swiftui.md section 5.2) through JavaScriptCore.
/// Each reply must equal the TypeScript engine's reply (timings set to 0), and must decode into the Swift types.
/// A later Swift port of the engine must pass the same cases.
final class GoldenTests: XCTestCase {
    private struct Case: Decodable { var name: String; var method: String }

    private func resource(_ name: String, _ ext: String) throws -> URL {
        try XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: ext), "\(name).\(ext) missing: run apps/ios/scripts/prep.sh")
    }

    private func loadedBridge() async throws -> EngineBridge {
        let bridge = try EngineBridge(bundle: Bundle(for: EngineBridge.self))
        let info = try await bridge.loadTimetable(try Data(contentsOf: try resource("fixture-timetable", "bin")))
        XCTAssertEqual(info.stops, 4)
        return bridge
    }

    /// Sets every "ms" and "loadMs" to 0, as the golden file does.
    private func zeroTimings(_ value: Any) -> Any {
        if let list = value as? [Any] { return list.map(zeroTimings) }
        if let dict = value as? [String: Any] {
            var out: [String: Any] = [:]
            for (k, v) in dict { out[k] = (k == "ms" || k == "loadMs") ? 0 : zeroTimings(v) }
            return out
        }
        return value
    }

    func testRepliesMatchTheTypeScriptEngine() async throws {
        let bridge = try await loadedBridge()
        let data = try Data(contentsOf: try resource("cases", "json"))
        let raw = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        XCTAssertGreaterThan(raw.count, 5)
        for item in raw {
            let name = item["name"] as? String ?? "?"
            let method = try XCTUnwrap(item["method"] as? String)
            let args = String(decoding: try JSONSerialization.data(withJSONObject: item["args"] ?? [:]), as: UTF8.self)
            let reply = await bridge.callRaw(method, json: args)
            let got = zeroTimings(try JSONSerialization.jsonObject(with: Data(reply.utf8)))
            let want = item["reply"] ?? NSNull()
            XCTAssertEqual(got as? NSDictionary, want as? NSDictionary, "case: \(name)")
        }
    }

    func testEverySuccessfulReplyDecodes() async throws {
        let bridge = try await loadedBridge()
        let data = try Data(contentsOf: try resource("cases", "json"))
        let raw = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        var decoded = 0
        for item in raw {
            guard let reply = item["reply"] as? [String: Any], reply["ok"] as? Bool == true else { continue }
            let method = try XCTUnwrap(item["method"] as? String)
            let args = String(decoding: try JSONSerialization.data(withJSONObject: item["args"] ?? [:]), as: UTF8.self)
            // Decode through the same path the app uses (call → typed), by re-sending the raw JSON arguments.
            switch method {
            case "info": _ = try await bridge.info()
            case "searchPlaces": _ = try await bridge.call(method, RawJSON(args), as: [PlaceHit].self)
            case "plan": _ = try await bridge.call(method, RawJSON(args), as: PlanResult.self)
            case "multiStopBuild": _ = try await bridge.call(method, RawJSON(args), as: MultiStopBuildReply.self)
            case "planMultiStop": _ = try await bridge.call(method, RawJSON(args), as: MultiStopResult.self)
            default: XCTFail("No Swift type for \(method)")
            }
            decoded += 1
        }
        XCTAssertGreaterThanOrEqual(decoded, 8)
    }

    func testErrorsComeBackAsBridgeErrors() async throws {
        let bridge = try await loadedBridge()
        do {
            _ = try await bridge.plan(JourneyQuery(origin: Point(lat: -33.8, lon: 151), destination: Point(lat: -33.8, lon: 151.01), date: "8/12/2026", departAt: 0))
            XCTFail("expected an error")
        } catch BridgeError.engine(let code, _) {
            XCTAssertEqual(code, "bad-args")
        }
    }
}

/// Sends JSON text unchanged as the arguments of a typed call.
private struct RawJSON: Encodable {
    let text: String
    init(_ text: String) { self.text = text }
    func encode(to encoder: Encoder) throws {
        let object = try JSONSerialization.jsonObject(with: Data(text.utf8))
        try AnyEncodable(object).encode(to: encoder)
    }
}

private struct AnyEncodable: Encodable {
    let value: Any
    init(_ value: Any) { self.value = value }
    func encode(to encoder: Encoder) throws {
        switch value {
        case let d as [String: Any]:
            var c = encoder.container(keyedBy: Key.self)
            for (k, v) in d { try c.encode(AnyEncodable(v), forKey: Key(k)) }
        case let a as [Any]:
            var c = encoder.unkeyedContainer()
            for v in a { try c.encode(AnyEncodable(v)) }
        case let n as NSNumber where CFGetTypeID(n) == CFBooleanGetTypeID():
            var c = encoder.singleValueContainer(); try c.encode(n.boolValue)
        case let n as NSNumber:
            var c = encoder.singleValueContainer(); try c.encode(n.doubleValue)
        case let s as String:
            var c = encoder.singleValueContainer(); try c.encode(s)
        default:
            var c = encoder.singleValueContainer(); try c.encodeNil()
        }
    }
    private struct Key: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init(_ s: String) { stringValue = s }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }
}
