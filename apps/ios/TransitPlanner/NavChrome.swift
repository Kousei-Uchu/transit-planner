import MapKit
import SwiftUI

/// The parts every live guidance screen shares (v209): the banner on top, the bar underneath and the camera behind you.
extension View {
    /// The next instruction, white on the brand colour.
    func navBanner() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .foregroundStyle(.white)
            .tint(.white)
            .background(Theme.brandDeep, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .padding(.horizontal, 8)
    }
}

/// What is left on the left, mute and End on the right, and Recentre after the map has been dragged.
struct NavBar<Summary: View>: View {
    @Binding var speak: Bool
    let following: Bool
    let recentre: () -> Void
    var muted: () -> Void = {}
    @ViewBuilder let summary: Summary
    // Not private: that would make the memberwise initialiser private too.
    @Environment(\.dismiss) var dismiss

    var body: some View {
        VStack(spacing: 10) {
            if !following {
                Button("Recentre", systemImage: "location.north.line.fill", action: recentre).buttonStyle(.borderedProminent)
            }
            HStack(spacing: 12) {
                summary
                Spacer(minLength: 0)
                Button {
                    speak.toggle()
                    if !speak { muted() }
                } label: { Image(systemName: speak ? "speaker.wave.2.fill" : "speaker.slash.fill").font(.title3).frame(width: 52, height: 52) }
                    .accessibilityLabel(speak ? "Mute directions" : "Speak directions")
                Button("End") { dismiss() }
                    .font(.headline)
                    .frame(minWidth: 76, minHeight: 52)
                    .foregroundStyle(.white)
                    .background(.red, in: Capsule())
            }
            .padding(14)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
        .padding(.horizontal, 8)
    }
}

/// Arrival time, then minutes and distance left.
struct NavArrival: View {
    let seconds: Double
    let metres: Double

    var body: some View {
        VStack(alignment: .leading) {
            Text(Date().addingTimeInterval(seconds), style: .time).font(.timeStyle(.title))
            Text("\(Int((seconds / 60).rounded(.up))) min, \(DriveStyle.distance(metres))").foregroundStyle(.muted)
        }
        .accessibilityElement(children: .combine)
    }
}

enum NavCamera {
    /// Which way the route goes from here, in degrees from north, for a phone that is not moving and so has no course (v216).
    /// From the path point nearest the fix towards the first later point at least 30 m on. Nil when there is none.
    static func heading(along path: [CLLocationCoordinate2D], from fix: LocationFeed.Fix) -> Double? {
        let here = CLLocation(latitude: fix.lat, longitude: fix.lon)
        let points = path.map { CLLocation(latitude: $0.latitude, longitude: $0.longitude) }
        guard let near = points.indices.min(by: { points[$0].distance(from: here) < points[$1].distance(from: here) }),
              let ahead = points[near...].first(where: { $0.distance(from: points[near]) >= 30 }) else { return nil }
        let a = points[near].coordinate, b = ahead.coordinate
        let east = (b.longitude - a.longitude) * cos(a.latitude * .pi / 180)
        let degrees = atan2(east, b.latitude - a.latitude) * 180 / .pi
        return degrees < 0 ? degrees + 360 : degrees
    }

    /// Looks ahead from behind. Faster means further out.
    static func behind(_ fix: LocationFeed.Fix, course: Double, nearest: Double) -> MapCameraPosition {
        .camera(MapCamera(centerCoordinate: CLLocationCoordinate2D(latitude: fix.lat, longitude: fix.lon),
                          distance: nearest + min(fix.speedMps ?? 0, 30) * 30, heading: course, pitch: 55))
    }
}
