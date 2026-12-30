import Foundation
import Security

/// Downloads TfNSW's GTFS-realtime feeds straight from the phone with the person's own API key (docs/ios-native-swiftui.md 7.2,
/// option B). The key lives only in the Keychain and is sent only to api.transport.nsw.gov.au. Nothing about the person or the
/// journey is sent with a feed: it is the same download for everyone. Toll prices are the exception (see `tollMatch`).
enum LiveError: LocalizedError, Equatable {
    case noKey
    case rejected
    case http(Int)
    case network(String)

    var errorDescription: String? {
        switch self {
        case .noKey: return "Add your Transport for NSW key in Settings to see live times."
        case .rejected: return "Transport for NSW did not accept the key. Check it in Settings."
        case .http(let code): return "Transport for NSW answered HTTP \(code)."
        case .network(let message): return message
        }
    }
}

struct LiveClient {
    static let base = URL(string: "https://api.transport.nsw.gov.au")!

    var session: URLSession = .shared

    /// The request for one feed. Separate from `fetch` so a test can check exactly what would be sent.
    static func request(path: String, key: String) -> URLRequest? {
        guard let url = URL(string: path, relativeTo: base)?.absoluteURL else { return nil }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        request.setValue("apikey \(key.trimmingCharacters(in: .whitespacesAndNewlines))", forHTTPHeaderField: "Authorization")
        request.setValue("application/x-google-protobuf", forHTTPHeaderField: "Accept")
        return request
    }

    /// Prices a route's tolls (v178). Unlike the feeds this sends part of the journey, the route itself, so it runs only when asked.
    func tollMatch(body: String, key: String) async throws -> String {
        guard var request = Self.request(path: "/v2/roads/toll_calc/match", key: key) else { throw LiveError.network("Bad address") }
        request.httpMethod = "POST"
        request.httpBody = Data(body.utf8)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await session.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 401 || status == 403 { throw LiveError.rejected }
            guard (200..<300).contains(status) else { throw LiveError.http(status) }
            return String(decoding: data, as: UTF8.self)
        } catch let error as LiveError {
            throw error
        } catch {
            throw LiveError.network(error.localizedDescription)
        }
    }

    /// `accept` is for the feeds that are not protobuf, such as the hazard files.
    func fetch(path: String, key: String, accept: String? = nil) async throws -> Data {
        guard var request = Self.request(path: path, key: key) else { throw LiveError.network("Bad feed address \(path)") }
        if let accept { request.setValue(accept, forHTTPHeaderField: "Accept") }
        do {
            let (data, response) = try await session.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 401 || status == 403 { throw LiveError.rejected }
            guard (200..<300).contains(status) else { throw LiveError.http(status) }
            return data
        } catch let error as LiveError {
            throw error
        } catch {
            throw LiveError.network(error.localizedDescription)
        }
    }
}

/// The person's TfNSW key, kept in the iPhone Keychain (not in UserDefaults, not in a file).
enum KeyStore {
    private static let service = "local.transitplanner.tfnsw-key"
    private static let account = "api-key"

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    static func load() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data,
              let text = String(data: data, encoding: .utf8) else { return nil }
        let key = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return key.isEmpty ? nil : key
    }

    /// Replaces any saved key. An empty key removes it. Returns false if the Keychain refused.
    @discardableResult
    static func save(_ key: String) -> Bool {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        SecItemDelete(query as CFDictionary)
        if trimmed.isEmpty { return true }
        var q = query
        q[kSecValueData as String] = Data(trimmed.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func remove() { SecItemDelete(query as CFDictionary) }
}
