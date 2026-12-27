import SwiftUI

struct CrossingDefaults: Decodable {
    struct Row: Decodable, Identifiable { var kind: String; var label: String; var enabled: Bool; var wording: String; var delivery: [String]; var strength: String; var id: String { kind } }
    var leadSec: Double
    var quietGapSec: Double
    var afterM: Double
    var situations: [Row]
}

/// What the traveller changed; the engine lays it over the preset (spec 3.6, v126). Kept on this iPhone.
struct CrossingPrefs: Codable, Equatable {
    struct Change: Codable, Equatable { var enabled: Bool?; var wording: String?; var delivery: [String]?; var strength: String? }
    var enabled: Bool = true
    var situations: [String: Change] = [:]
    var leadSec: Double?
    var quietGapSec: Double?
    var afterM: Double?

    private static let key = "crossingPrefs"
    static func load() -> CrossingPrefs {
        guard let data = UserDefaults.standard.data(forKey: key), let prefs = try? JSONDecoder().decode(CrossingPrefs.self, from: data) else { return CrossingPrefs() }
        return prefs
    }
    func save() { UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: Self.key) }
}

struct CrossingPrefsView: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var prefs = CrossingPrefs.load()
    @State private var rows: [CrossingDefaults.Row] = []
    @State private var standardLead: Double = 6
    @State private var standardGap: Double = 8
    @State private var standardAfter: Double = 10

    var body: some View {
        Form {
            Toggle("Warn me about crossings", isOn: $prefs.enabled)
            if prefs.enabled {
                Stepper("Warn \(Int(prefs.leadSec ?? standardLead)) seconds ahead", value: Binding(
                    get: { prefs.leadSec ?? standardLead }, set: { prefs.leadSec = $0 }), in: 3...20, step: 1)
                Stepper("At least \(Int(prefs.quietGapSec ?? standardGap)) s between warnings", value: Binding(
                    get: { prefs.quietGapSec ?? standardGap }, set: { prefs.quietGapSec = $0 }), in: 0...30, step: 1)
                Stepper("Stay active \(Int(prefs.afterM ?? standardAfter)) m past a crossing", value: Binding(
                    get: { prefs.afterM ?? standardAfter }, set: { prefs.afterM = $0 }), in: 0...50, step: 5)
                ForEach(rows) { row in
                    Section {
                        Toggle(row.label, isOn: Binding(
                            get: { prefs.situations[row.kind]?.enabled ?? row.enabled },
                            set: { prefs.situations[row.kind, default: .init()].enabled = $0 }))
                        if prefs.situations[row.kind]?.enabled ?? row.enabled {
                            TextField("Say nothing", text: Binding(
                                get: { prefs.situations[row.kind]?.wording ?? row.wording },
                                set: { prefs.situations[row.kind, default: .init()].wording = $0 }))
                            Toggle("Strong vibration", isOn: Binding(
                                get: { (prefs.situations[row.kind]?.strength ?? row.strength) == "firm" },
                                set: { prefs.situations[row.kind, default: .init()].strength = $0 ? "firm" : "gentle" }))
                            ForEach([("speech", "Speak"), ("chime", "Chime"), ("haptic", "Vibrate")], id: \.0) { way, name in
                                Toggle(name, isOn: Binding(
                                    get: { (prefs.situations[row.kind]?.delivery ?? row.delivery).contains(way) },
                                    set: { on in
                                        var list = (prefs.situations[row.kind]?.delivery ?? row.delivery).filter { $0 != way }
                                        if on { list.append(way) }
                                        prefs.situations[row.kind, default: .init()].delivery = list
                                    }))
                            }
                        }
                    }
                }
            }
            Button("Reset to standard") { prefs = CrossingPrefs() }
        }
        .navigationTitle("Crossing prompts")
        .task {
            guard let defaults = await model.crossingDefaults() else { return }
            rows = defaults.situations
            standardLead = defaults.leadSec
            standardGap = defaults.quietGapSec
            standardAfter = defaults.afterM
        }
        .onChange(of: prefs) { _, new in new.save() }
    }
}
