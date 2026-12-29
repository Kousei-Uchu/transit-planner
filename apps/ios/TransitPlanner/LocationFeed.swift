import CoreLocation
import Foundation

/// The phone's position while a journey is followed (docs/navigation.md). Only while the follow screen is open, only "when in
/// use", and the position stays on the phone: it goes to the engine running inside the app and nowhere else.
@MainActor
final class LocationFeed: NSObject, ObservableObject, CLLocationManagerDelegate {
    struct Fix: Equatable {
        var lat: Double
        var lon: Double
        var accuracyM: Double
        var at: Date
        /// Metres a second, when the phone knows it.
        var speedMps: Double? = nil
        /// Compass course in degrees, only while moving fast enough for it to mean something.
        var courseDeg: Double? = nil
    }

    @Published private(set) var fix: Fix?
    @Published private(set) var authorization: CLAuthorizationStatus
    @Published private(set) var problem: String?

    private let manager = CLLocationManager()

    override init() {
        authorization = .notDetermined
        super.init()
        authorization = manager.authorizationStatus
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 5
        manager.activityType = .otherNavigation
    }

    var denied: Bool { authorization == .denied || authorization == .restricted }

    /// True when the app was built with the location background mode (`UIBackgroundModes` in the Info.plist). Turning on
    /// background updates without it crashes, so this is checked first.
    static var backgroundLocationAvailable: Bool {
        (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("location") ?? false
    }

    /// `background: true` keeps positions coming with the screen off (walking directions, v107). iOS shows its blue "using your
    /// location" bar while it does. Still "when in use" permission, and still only while the screen that asked is open.
    func start(background: Bool = false) {
        problem = nil
        if background && Self.backgroundLocationAvailable {
            manager.allowsBackgroundLocationUpdates = true
            manager.pausesLocationUpdatesAutomatically = false
            manager.showsBackgroundLocationIndicator = true
        }
        if authorization == .notDetermined { manager.requestWhenInUseAuthorization() }
        manager.startUpdatingLocation()
    }

    func stop() {
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        manager.showsBackgroundLocationIndicator = false
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            self.authorization = status
            if status == .authorizedWhenInUse || status == .authorizedAlways { self.manager.startUpdatingLocation() }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last, last.horizontalAccuracy >= 0 else { return }
        let fix = Fix(lat: last.coordinate.latitude, lon: last.coordinate.longitude, accuracyM: last.horizontalAccuracy, at: last.timestamp,
                      speedMps: last.speed >= 0 ? last.speed : nil,
                      courseDeg: last.course >= 0 && last.speed > 2 ? last.course : nil)
        Task { @MainActor in self.fix = fix; self.problem = nil }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let message = (error as? CLError)?.code == .denied ? "Location is off for this app." : "No position yet: \(error.localizedDescription)"
        Task { @MainActor in self.problem = message }
    }
}
