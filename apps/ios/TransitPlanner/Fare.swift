import Foundation

/// Cents are Double so that a fractional value from the engine can never make a plan fail to decode.
/// An Opal fare estimate for one journey, as the engine bridge sends it (packages/fares, docs/opal-fares.md).
/// Always an estimate: Opal's own charge may differ. Unknown keys are ignored.
struct FareEstimate: Decodable, Hashable {
    var tableId: String
    var passenger: String
    var lowCents: Double
    var expectedCents: Double
    var highCents: Double
    /// True when the distance puts the fare in more than one price; `display` is then a range.
    var uncertain: Bool
    var airportFeeCents: Double
    var capped: Bool
    var weeklyCapped: Bool
    /// False when a leg could not be priced (for example a coach).
    var complete: Bool
    var notes: [String]
    /// "$5.38", or "$4.33 to $5.38".
    /// "$5.38", or "$4.33 to $5.38". For a party (v117) this is the total for everyone, and `party` says who.
    var display: String
    var partCount: Int
    /// Set when the plan was for more than one person.
    var party: PartyTotal?

    private enum Key: String, CodingKey {
        case tableId, passenger, lowCents, expectedCents, highCents, uncertain, airportFeeCents, capped, weeklyCapped, complete, notes, display, parts, party
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        tableId = try c.decode(String.self, forKey: .tableId)
        passenger = try c.decode(String.self, forKey: .passenger)
        lowCents = try c.decode(Double.self, forKey: .lowCents)
        expectedCents = try c.decode(Double.self, forKey: .expectedCents)
        highCents = try c.decode(Double.self, forKey: .highCents)
        uncertain = try c.decode(Bool.self, forKey: .uncertain)
        airportFeeCents = try c.decode(Double.self, forKey: .airportFeeCents)
        capped = try c.decode(Bool.self, forKey: .capped)
        weeklyCapped = try c.decode(Bool.self, forKey: .weeklyCapped)
        complete = try c.decode(Bool.self, forKey: .complete)
        notes = try c.decode([String].self, forKey: .notes)
        let single = try c.decode(String.self, forKey: .display)
        // A problem with the party total must never hide the fare, so it is read with `try?`.
        party = try? c.decode(PartyTotal.self, forKey: .party)
        display = party?.display ?? single
        // Only the number of priced parts is needed: a journey that is all walking has none and shows no fare.
        partCount = (try? c.decode([IgnoredPart].self, forKey: .parts).count) ?? 0
    }

    private struct IgnoredPart: Decodable {}

    /// What the trip costs everyone, airport fees included, to set against driving (v199).
    var totalCents: Double {
        if let party { return party.expectedCents + (party.airportFeeCents ?? 0) }
        return expectedCents + airportFeeCents
    }

    /// Nothing to show for a journey with no priced part (all walking).
    var isPriced: Bool { partCount > 0 }

    /// "Fare est. $4.33 + airport fee", for the journey list.
    var shortText: String {
        "Fare est. \(display)" + (party.map { " for \($0.people) people" } ?? "") + (airportFeeCents > 0 ? " + airport fee" : "")
    }

    /// The sentence under the journey summary: the estimate, any cap, and the assumptions, in plain words.
    var longText: String {
        var text = "Estimated Opal fare \(display)"
        if let party { text += " for \(party.label) (" + party.lines.map { "\($0.count) at \(Format.cents($0.eachExpectedCents))" }.joined(separator: ", ") + ")" }
        if capped { text += " (daily cap)" }
        if weeklyCapped { text += " (weekly cap)" }
        text += "."
        // The first note is always the generic "Estimate only" line, which the heading already says.
        let rest = notes.dropFirst().joined(separator: " ")
        if !rest.isEmpty { text += " " + rest }
        text += " Based on the \(tableId.replacingOccurrences(of: "nsw-opal-", with: "")) price list."
        return text
    }
}

/// Who the fare is for. The raw value is what the engine bridge expects.
enum PassengerType: String, CaseIterable, Identifiable {
    case adult, child, concession, gold
    var id: String { rawValue }
    var label: String {
        switch self {
        case .adult: return "Adult"
        case .child: return "Child or youth"
        case .concession: return "Concession"
        case .gold: return "Senior or pensioner (Gold)"
        }
    }
    var singular: String {
        switch self {
        case .adult: return "adult"
        case .child: return "child or youth"
        case .concession: return "concession"
        case .gold: return "senior or pensioner"
        }
    }
    var plural: String {
        switch self {
        case .adult: return "adults"
        case .child: return "children or youths"
        case .concession: return "concessions"
        case .gold: return "seniors or pensioners"
        }
    }
}

/// The fare for everyone in the party, for one journey (v117). Each person's own estimate is multiplied by the head count.
struct PartyTotal: Decodable, Hashable {
    var people: Int
    var expectedCents: Double
    var airportFeeCents: Double?
    var display: String
    var label: String
    var lines: [Line]

    struct Line: Decodable, Hashable {
        var passenger: String
        var count: Int
        var eachExpectedCents: Double
    }
}

/// What `parseParty` returns.
struct ParsedParty: Decodable {
    var party: [String: Int]
    var unknown: [String]
    var notCounted: [String]
}
