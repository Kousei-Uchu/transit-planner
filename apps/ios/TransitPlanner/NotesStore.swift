import Foundation

/// Keeps the traveller's vehicle notes on this iPhone (docs/vehicle-features.md 3.5): a JSON file in Application Support, never sent
/// anywhere. The file is the engine's own list (`{schema, notes}`); Swift does not read inside it. Moving notes to another device is
/// the export and import of one JSON file, as on the web.
enum NotesStore {
    static func defaultURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("vehicle-notes.json")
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
