import XCTest
@testable import TransitPlanner

/// Decoding and wording of the fare estimate. Needs no timetable.
final class FareTests: XCTestCase {
    private func fareJSON(display: String = "$4.33", airport: Int = 0, capped: Bool = false, parts: Int = 1, extra: String = "") -> String {
        let partList = Array(repeating: #"{"group":"rail","band":1}"#, count: parts).joined(separator: ",")
        return """
        {"estimate":true,"tableId":"nsw-opal-2025-07-14","passenger":"adult","lowCents":433,"expectedCents":433.0,"highCents":433,
         "uncertain":false,"airportFeeCents":\(airport),"rawCents":433,"capped":\(capped),"dailyCapCents":1850,"weeklyCapCents":9250,
         "weeklyCapped":false,"journeys":1,"parts":[\(partList)],"complete":true,
         "notes":["Estimate only. Opal may charge differently.","Some train distances are estimated."],"display":"\(display)"\(extra)}
        """
    }

    private func decode(_ json: String) throws -> FareEstimate {
        try JSONDecoder().decode(FareEstimate.self, from: Data(json.utf8))
    }

    func testDecodesTheBridgeReply() throws {
        let f = try decode(fareJSON())
        XCTAssertEqual(f.display, "$4.33")
        XCTAssertEqual(f.expectedCents, 433)
        XCTAssertTrue(f.isPriced)
        XCTAssertEqual(f.passenger, "adult")
    }

    func testAJourneyWithNoPricedPartShowsNoFare() throws {
        XCTAssertFalse(try decode(fareJSON(parts: 0)).isPriced)
    }

    func testWording() throws {
        XCTAssertEqual(try decode(fareJSON()).shortText, "Fare est. $4.33")
        XCTAssertEqual(try decode(fareJSON(airport: 1500)).shortText, "Fare est. $4.33 + airport fee")
        let long = try decode(fareJSON(capped: true)).longText
        XCTAssertTrue(long.hasPrefix("Estimated Opal fare $4.33 (daily cap)."), long)
        XCTAssertFalse(long.contains("Estimate only"), "the generic first note is not repeated")
        XCTAssertTrue(long.contains("Some train distances are estimated."))
        XCTAssertTrue(long.hasSuffix("Based on the 2025-07-14 price list."), long)
    }

    func testPlanResultStillDecodesWhenTheFaresAreBroken() throws {
        let journey = #"{"legs":[],"departSec":0,"arriveSec":60,"durationSec":60,"transfers":0,"walkSec":0,"walkM":0,"arrivalRange":{"optimisticSec":0,"expectedSec":60,"conservativeSec":60},"status":"scheduled"}"#
        let good = try JSONDecoder().decode(PlanResult.self, from: Data(#"{"journeys":[\#(journey)],"fares":[\#(fareJSON())],"ms":3}"#.utf8))
        XCTAssertEqual(good.fares?.count, 1)
        let broken = try JSONDecoder().decode(PlanResult.self, from: Data(#"{"journeys":[\#(journey)],"fares":[{"nonsense":1}],"ms":3}"#.utf8))
        XCTAssertEqual(broken.journeys.count, 1)
        XCTAssertNil(broken.fares)
        let old = try JSONDecoder().decode(PlanResult.self, from: Data(#"{"journeys":[\#(journey)],"ms":3}"#.utf8))
        XCTAssertNil(old.fares, "an older engine script sends no fares")
    }

    func testPassengerValuesMatchTheBridge() {
        XCTAssertEqual(PassengerType.allCases.map(\.rawValue), ["adult", "child", "concession", "gold"])
    }

    /// v117: a party total replaces the displayed fare, says who it is for, and a broken party never hides the fare.
    func testPartyTotalReplacesTheDisplayedFare() throws {
        let party = #","party":{"people":4,"expectedCents":1860.0,"display":"$18.60","label":"2 adults, 1 senior or pensioner, 1 child or youth","lines":[{"passenger":"adult","count":2,"eachExpectedCents":433.0},{"passenger":"gold","count":1,"eachExpectedCents":250.0},{"passenger":"child","count":1,"eachExpectedCents":217.0}]}"#
        let f = try decode(fareJSON(extra: party))
        XCTAssertEqual(f.display, "$18.60")
        XCTAssertEqual(f.party?.people, 4)
        XCTAssertEqual(f.shortText, "Fare est. $18.60 for 4 people")
        XCTAssertTrue(f.longText.contains("2 at $4.33"), f.longText)
        let broken = try decode(fareJSON(extra: #","party":{"nonsense":1}"#))
        XCTAssertNil(broken.party)
        XCTAssertEqual(broken.display, "$4.33")
    }

    func testPartyWordsAndLabels() {
        XCTAssertEqual(PassengerType.gold.plural, "seniors or pensioners")
        XCTAssertEqual(PassengerType.child.singular, "child or youth")
        XCTAssertEqual(Format.cents(1860), "$18.60")
    }
}
