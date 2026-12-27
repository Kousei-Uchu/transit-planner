import Foundation

/// Keeps the personal walking log and the learning switch on this iPhone (docs/walking-prediction.md sections 7 and 10).
/// The log is a small JSON file in Application Support; it never leaves the phone. Nothing here sends anything anywhere.
/// The switch is off until the person turns it on (owner, 8 December).
enum PaceStore {
    static let learnKey = "learnWalkingPace"

    static var learnEnabled: Bool {
        get { UserDefaults.standard.bool(forKey: learnKey) }
        set { UserDefaults.standard.set(newValue, forKey: learnKey) }
    }

    static func defaultURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("walk-pace.json")
    }

    /// The saved log, or nil when nothing usable is saved. The engine checks it again on the way in.
    static func load(from url: URL = defaultURL()) -> PaceState? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(PaceState.self, from: data)
    }

    /// Returns false when the file could not be written. Written atomically, so a crash leaves the old log, not half of a new one.
    @discardableResult
    static func save(_ state: PaceState, to url: URL = defaultURL()) -> Bool {
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(state).write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }
}
