import XCTest
@testable import TransitPlanner

/// Vehicles and notes on the iPhone (M5a, v108): the replies decode, the notes file round-trips, and the engine's note rules
/// answer through JavaScriptCore the way the TypeScript tests say they do (packages/bridge/test/bridge.test.ts).
final class VehicleNotesTests: XCTestCase {
    private func loadedBridge() async throws -> EngineBridge {
        let bridge = try EngineBridge(bundle: Bundle(for: EngineBridge.self))
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "fixture-timetable", withExtension: "bin"), "fixture-timetable.bin missing: run apps/ios/scripts/prep.sh")
        _ = try await bridge.loadTimetable(try Data(contentsOf: url))
        return bridge
    }

    func testDecodesWhatTheEngineSendsForAVehicleLeg() throws {
        let json = #"""
        {"vehiclesLoaded":true,"fetchedAtMs":1796722800000,"serviceDate":"2026-12-08","markers":[{"legIndex":1,"lat":-33.87,"lon":151.2,"bearing":90,"mode":"rail","routeId":"R1","routeShortName":"T1","label":"T1: Waratah (A set)"}],
         "legs":[{"legIndex":1,"tripKey":"T-1","mode":"rail","routeShortName":"T1","routeId":"R1",
           "view":{"present":true,"headline":"Waratah (A set)","fleet":{"found":true,"className":"Waratah (A set)","matchedOn":"A"},
                   "setNumber":{"value":"T 45","source":"typed by you"},"occupancyText":"Few seats","position":{"text":"Position 30 s ago.","ageSec":30,"drawable":true},
                   "consist":[{"order":1,"label":"Car 1","occupancy":"many_seats","occupancyText":"Many seats","facilities":[{"text":"Quiet carriage","source":"feed"}]},{"order":2,"label":"Car 2","facilities":[]}],
                   "layoutNote":"Which end is the front is not confirmed.","carIds":{"ids":["1484","8388"],"matchesConsist":true}},
           "targets":[{"scope":"carriage","key":"set:T 45/car 1","label":"Car 1"},{"scope":"route","key":"R1","label":"Route R1"}],
           "notes":[{"id":"n1","scope":"route","key":"R1","text":"Quiet","tags":["quiet"],"rating":4,"seenOn":"2026-12-08","route":"T1","createdAt":"2026-12-08T00:00:00.000Z","updatedAt":"2026-12-08T00:00:00.000Z"}]},
          {"legIndex":3,"tripKey":"B-9","mode":"bus","routeShortName":"391","routeId":"R9",
           "view":{"present":false,"headline":"Vehicle not assigned yet","fleet":{"found":false,"message":"No fleet details."},"position":{"text":"No position.","drawable":false},"consist":[]},
           "targets":[],"notes":[]}]}
        """#
        let s = try JSONDecoder().decode(VehicleSnapshot.self, from: Data(json.utf8))
        XCTAssertTrue(s.vehiclesLoaded)
        XCTAssertEqual(s.legs.count, 2)
        XCTAssertEqual(s.legs[0].view.fleet.className, "Waratah (A set)")
        XCTAssertEqual(s.legs[0].view.setNumber?.source, "typed by you")
        XCTAssertEqual(s.legs[0].view.consist.map(\.label), ["Car 1", "Car 2"])
        XCTAssertEqual(s.legs[0].view.consist[0].facilities.first?.source, "feed")
        XCTAssertEqual(s.legs[0].targets.map(\.scope), ["carriage", "route"])
        XCTAssertEqual(s.legs[0].notes.first?.rating, 4)
        XCTAssertFalse(s.legs[1].view.present)
        XCTAssertEqual(s.legs[1].view.fleet.message, "No fleet details.")
        XCTAssertNil(s.legs[1].view.setNumber)
        XCTAssertEqual(s.markers.first?.bearing, 90)
    }

    func testTheNotesAreSavedAndReadBack() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("notes-\(UUID().uuidString)/vehicle-notes.json")
        XCTAssertNil(NotesStore.load(from: url))
        let state = JSONValue.object(["schema": .number(1), "notes": .array([])])
        XCTAssertTrue(NotesStore.save(state, to: url))
        XCTAssertEqual(NotesStore.load(from: url), state)
        try Data("nope".utf8).write(to: url)
        XCTAssertNil(NotesStore.load(from: url))
    }

    func testTheEngineKeepsNotesWithTheSharedRules() async throws {
        let bridge = try await loadedBridge()
        let empty = try await bridge.notesView(nil)
        XCTAssertTrue(empty.notes.isEmpty)

        func request(_ state: JSONValue, id: String, text: String, rating: Int? = nil) -> NoteAddRequest {
            NoteAddRequest(state: state, id: id, nowIso: "2026-12-08T00:00:00.000Z", scope: "route", key: "R1", text: text, tags: ["#Quiet", "quiet"], rating: rating, seenOn: "2026-12-08", route: "T1")
        }
        let added = try await bridge.noteAdd(request(empty.state, id: "n1", text: " Quiet at this time ", rating: 4))
        XCTAssertTrue(added.ok)
        XCTAssertEqual(added.notes.first?.text, "Quiet at this time")
        XCTAssertEqual(added.notes.first?.tags, ["quiet"])
        XCTAssertEqual(added.notes.first?.rating, 4)

        // An empty note is refused in the engine's words and the list is unchanged.
        let refused = try await bridge.noteAdd(request(added.state, id: "n2", text: "   "))
        XCTAssertFalse(refused.ok)
        XCTAssertEqual(refused.error, "Write something in the note first.")
        XCTAssertEqual(refused.notes.map(\.id), ["n1"])

        // `nil` leaves the rating alone; `.some(nil)` clears it.
        let kept = try await bridge.noteEdit(state: added.state, id: "n1", nowIso: "2026-12-08T01:00:00.000Z", text: "Busy now", tags: nil, rating: nil)
        XCTAssertEqual(kept.notes.first?.rating, 4)
        XCTAssertEqual(kept.notes.first?.text, "Busy now")
        let cleared = try await bridge.noteEdit(state: kept.state, id: "n1", nowIso: "2026-12-08T02:00:00.000Z", text: nil, tags: nil, rating: Int??.some(nil))
        XCTAssertNil(cleared.notes.first?.rating)

        // Export then import into an empty list gives the note back; a bad file is refused and nothing changes.
        let exported = try await bridge.notesExport(state: cleared.state, nowIso: "2026-12-08T03:00:00.000Z")
        let imported = try await bridge.notesImport(state: empty.state, json: exported.json)
        XCTAssertEqual(imported.added, 1)
        XCTAssertEqual(imported.notes.map(\.id), ["n1"])
        let bad = try await bridge.notesImport(state: cleared.state, json: "not json")
        XCTAssertNotNil(bad.error)
        XCTAssertEqual(bad.notes.map(\.id), ["n1"])

        let removed = try await bridge.noteRemove(state: cleared.state, id: "n1")
        XCTAssertTrue(removed.notes.isEmpty)
    }

    func testVehiclesNeedAPlanFirst() async throws {
        let bridge = try await loadedBridge()
        let needs = try await bridge.vehicleNeeds()
        XCTAssertTrue(needs.feeds.isEmpty)
        XCTAssertTrue(needs.tripIds.isEmpty)
        do {
            _ = try await bridge.vehicleLegs(index: 0, nowMs: 0, typed: [:], state: nil)
            XCTFail("vehicleLegs should refuse before a plan")
        } catch BridgeError.engine(let code, _) {
            XCTAssertEqual(code, "bad-args")
        }
        do {
            _ = try await bridge.loadVehicleFeed(Data(), fetchedAt: Date())
            XCTFail("loadVehicleFeed should refuse before a plan")
        } catch BridgeError.engine(let code, _) {
            XCTAssertEqual(code, "bad-args")
        }
    }
}
