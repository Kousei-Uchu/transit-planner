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

/// NSW FuelCheck (v195): the driver's own api.nsw key and secret buy a short-lived token, which fetches nearby prices.
enum FuelError: LocalizedError {
    case noKey, rejected, unreadable
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .noKey: return "Add your FuelCheck key and secret in Settings to get prices."
        case .rejected: return "api.nsw did not accept the FuelCheck key. Check it in Settings."
        case .unreadable: return "FuelCheck answered with something the app does not understand."
        case .http(let code): return "FuelCheck answered HTTP \(code)."
        }
    }
}

struct FuelKeys: Codable { var key: String; var secret: String }

/// Kept in the Keychain, like the Transport for NSW key.
enum FuelKeyStore {
    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "local.transitplanner.fuelcheck", kSecAttrAccount as String: "api-key"]
    }

    static func load() -> FuelKeys? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(FuelKeys.self, from: data)
    }

    @discardableResult
    static func save(key: String, secret: String) -> Bool {
        let keys = FuelKeys(key: key.trimmingCharacters(in: .whitespacesAndNewlines), secret: secret.trimmingCharacters(in: .whitespacesAndNewlines))
        guard !keys.key.isEmpty, !keys.secret.isEmpty, let data = try? JSONEncoder().encode(keys) else { return false }
        SecItemDelete(query as CFDictionary)
        var q = query
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func remove() { SecItemDelete(query as CFDictionary) }
}

struct FuelClient {
    static let base = "https://api.onegov.nsw.gov.au"

    var session: URLSession = .shared

    func nearby(body: String, keys: FuelKeys) async throws -> String {
        var ask = URLRequest(url: URL(string: Self.base + "/oauth/client_credential/accesstoken?grant_type=client_credentials")!)
        ask.setValue("Basic " + Data("\(keys.key):\(keys.secret)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        struct Token: Decodable { var access_token: String }
        guard let token = try? JSONDecoder().decode(Token.self, from: try await send(ask)) else { throw FuelError.unreadable }

        var request = URLRequest(url: URL(string: Self.base + "/FuelPriceCheck/v1/fuel/prices/nearby")!)
        request.httpMethod = "POST"
        request.httpBody = Data(body.utf8)
        let stamp = DateFormatter()
        stamp.locale = Locale(identifier: "en_US_POSIX")
        stamp.timeZone = TimeZone(identifier: "UTC")
        stamp.dateFormat = "dd/MM/yyyy hh:mm:ss a"
        request.setValue("Bearer " + token.access_token, forHTTPHeaderField: "Authorization")
        request.setValue(keys.key, forHTTPHeaderField: "apikey")
        request.setValue(UUID().uuidString, forHTTPHeaderField: "transactionid")
        request.setValue(stamp.string(from: Date()), forHTTPHeaderField: "requesttimestamp")
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        return String(decoding: try await send(request), as: UTF8.self)
    }

    private func send(_ request: URLRequest) async throws -> Data {
        var request = request
        request.timeoutInterval = 20
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 || status == 403 { throw FuelError.rejected }
        guard (200..<300).contains(status) else { throw FuelError.http(status) }
        return data
    }
}
