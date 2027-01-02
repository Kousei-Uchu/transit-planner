import Foundation

/// Roads for a drive beyond the built-in area (v213), from the public OpenStreetMap server (Overpass). Only when the
/// person asks: it tells that server roughly where they are going. Pieces are kept for 30 days.
struct RoadTilesRequest: Encodable {
    var from: DriveRequest.Point
    var to: DriveRequest.Point
}
struct RoadTilesPlan: Decodable {
    struct Tile: Decodable { var key: String; var query: String }
    var found: Bool
    var tiles: [Tile]?
}

enum RoadDownload {
    struct Failed: LocalizedError {
        let errorDescription: String?
    }

    /// One piece at a time with a pause, as the public server asks. Returns `{"tiles": [...]}`.
    static func fetch(_ tiles: [RoadTilesPlan.Tile], progress: @escaping (Int, Int) -> Void) async throws -> Data {
        let folder = URL.cachesDirectory.appending(path: "road-tiles")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var all = Data("{\"tiles\":[".utf8)
        for (index, tile) in tiles.enumerated() {
            await MainActor.run { progress(index + 1, tiles.count) }
            let file = folder.appending(path: "\(tile.key).json")
            let age = (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate).map { Date().timeIntervalSince($0) }
            var piece = (age ?? .infinity) < 30 * 86_400 ? try? Data(contentsOf: file) : nil
            if piece == nil {
                piece = try await download(tile.query)
                try piece?.write(to: file, options: .atomic)
                try await Task.sleep(for: .seconds(1))
            }
            if index > 0 { all.append(Data(",".utf8)) }
            all.append(piece ?? Data("{}".utf8))
        }
        all.append(Data("]}".utf8))
        return all
    }

    private static func download(_ query: String) async throws -> Data {
        var request = URLRequest(url: URL(string: "https://overpass-api.de/api/interpreter")!, timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("transit-planner-personal/0.1", forHTTPHeaderField: "User-Agent")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let value = query.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        request.httpBody = Data("data=\(value)".utf8)
        for attempt in 1...3 {
            let (data, response) = try await URLSession.shared.data(for: request)
            // A busy server can answer 200 with an error page, so the reply must look like JSON.
            if (response as? HTTPURLResponse)?.statusCode == 200, data.first == UInt8(ascii: "{") { return data }
            if attempt < 3 { try await Task.sleep(for: .seconds(attempt * 10)) }
        }
        throw Failed(errorDescription: "The map data server is busy. Try again later; finished pieces are kept.")
    }
}
