import Contacts
import MapKit

/// What a suggestion is (v117). Stops and stations come from the engine and are found on this iPhone; the rest come from Apple Maps.
enum PlaceKind: String, Hashable {
    case stop, place, address, contact

    var symbol: String {
        switch self {
        case .stop: return "tram.fill"
        case .place: return "mappin.circle"
        case .address: return "house"
        case .contact: return "person.crop.circle"
        }
    }
}

/// Finds addresses, businesses and landmarks (Apple Maps), and the places people in Contacts live. Every result is only a point on the
/// map: the journey planner already plans from any coordinate by walking to the nearest stops.
///
/// Privacy: the typed text of an address or place search is sent to Apple Maps. Contacts are read only on this iPhone and only after the
/// person has switched the Contacts source on; just the street address of a contact that matches the typed name is sent to Apple Maps to
/// find its position. Both sources have a switch in Settings.
enum PlaceLookup {
    /// Greater Sydney, so "George Street" means this one first. Results outside it can still appear.
    static let sydney = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: -33.87, longitude: 151.21),
        span: MKCoordinateSpan(latitudeDelta: 1.6, longitudeDelta: 1.6))

    static var appleOn: Bool { UserDefaults.standard.object(forKey: "placeSearch") as? Bool ?? true }
    static var contactsOn: Bool { UserDefaults.standard.bool(forKey: "contactsSearch") }

    /// Addresses and places for what was typed. Quiet on any failure: stops and stations still work without it.
    static func apple(_ text: String, limit: Int = 5) async -> [PlaceHit] {
        let query = text.trimmingCharacters(in: .whitespaces)
        guard appleOn, query.count >= 3 else { return [] }
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = query
        request.region = sydney
        request.resultTypes = [.address, .pointOfInterest]
        guard let response = try? await MKLocalSearch(request: request).start() else { return [] }
        return response.mapItems.prefix(limit).map { hit(from: $0, kind: $0.pointOfInterestCategory == nil ? .address : .place) }
    }

    /// Contacts whose name matches and who have a street address, each placed on the map.
    static func contacts(_ text: String, limit: Int = 3) async -> [PlaceHit] {
        let query = text.trimmingCharacters(in: .whitespaces)
        guard contactsOn, query.count >= 2, isAuthorized else { return [] }
        let keys: [CNKeyDescriptor] = [CNContactFormatter.descriptorForRequiredKeys(for: .fullName), CNContactPostalAddressesKey as CNKeyDescriptor]
        let people = (try? CNContactStore().unifiedContacts(matching: CNContact.predicateForContacts(matchingName: query), keysToFetch: keys)) ?? []
        var out: [PlaceHit] = []
        for person in people.prefix(limit) {
            guard let address = person.postalAddresses.first?.value else { continue }
            let line = CNPostalAddressFormatter.string(from: address, style: .mailingAddress).replacingOccurrences(of: "\n", with: ", ")
            guard let item = await geocode(line) else { continue }
            let name = CNContactFormatter.string(from: person, style: .fullName) ?? query
            var found = hit(from: item, kind: .contact)
            found.name = name
            found.detail = line
            out.append(found)
        }
        return out
    }

    /// Asks for Contacts access. Returns whether it was granted.
    static func requestContacts() async -> Bool {
        (try? await CNContactStore().requestAccess(for: .contacts)) ?? false
    }

    /// Authorized, or limited access on iOS 18 and later (raw value 3).
    static var isAuthorized: Bool {
        let status = CNContactStore.authorizationStatus(for: .contacts)
        return status == .authorized || status.rawValue == 3
    }

    private static func geocode(_ line: String) async -> MKMapItem? {
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = line
        request.region = sydney
        request.resultTypes = [.address]
        return try? await MKLocalSearch(request: request).start().mapItems.first
    }

    private static func hit(from item: MKMapItem, kind: PlaceKind) -> PlaceHit {
        let coordinate = item.placemark.coordinate
        let title = item.placemark.title ?? ""
        let name = (item.name?.isEmpty == false ? item.name : nil) ?? title
        return PlaceHit(name: name, lat: coordinate.latitude, lon: coordinate.longitude, modes: [], stopCount: 0,
                        kind: kind, detail: title == name ? nil : title)
    }
}
