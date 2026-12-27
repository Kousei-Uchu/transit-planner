import Foundation

/// Keeps the saved trips on this iPhone (docs/saved-trips.md): a JSON file in Application Support, never sent anywhere,
/// not synced to the web app. The file is the engine's own list; Swift does not read inside it.
enum SavedTripsStore {
    static func defaultURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("saved-trips.json")
    }

    /// The stored list, or nil when nothing usable is saved. The engine checks it again on the way in.
    static func load(from url: URL = defaultURL()) -> JSONValue? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(JSONValue.self, from: data)
    }

    /// Written atomically, so a crash leaves the old list. Returns false when the file could not be written.
    @discardableResult
    static func save(_ state: JSONValue, to url: URL = defaultURL()) -> Bool {
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(state).write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }
}
