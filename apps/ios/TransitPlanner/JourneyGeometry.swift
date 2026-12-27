import Foundation

/// What to draw on the map for one journey. Pure data (no MapKit), so the unit tests can check it.
/// A ride follows its route shape when there is one (`paths`), else its stops joined in order.
struct JourneyGeometry {
    struct Coord: Hashable { var lat: Double; var lon: Double }

    struct Line: Identifiable, Hashable {
        var id: Int
        var coords: [Coord]
        /// "#RRGGBB".
        var colorHex: String
        var isWalk: Bool
    }

    enum MarkerKind { case start, end, change }

    struct Marker: Identifiable, Hashable {
        var id: Int
        var name: String
        var coord: Coord
        var kind: MarkerKind
    }

    var lines: [Line]
    var markers: [Marker]

    /// The box around everything drawn, padded, with a minimum size so a very short trip is not zoomed to street level.
    struct Region: Equatable {
        var centerLat: Double
        var centerLon: Double
        var latSpan: Double
        var lonSpan: Double
    }

    var region: Region {
        let all = lines.flatMap(\.coords) + markers.map(\.coord)
        guard let first = all.first else { return Region(centerLat: -33.8688, centerLon: 151.2093, latSpan: 0.2, lonSpan: 0.2) }
        var minLat = first.lat, maxLat = first.lat, minLon = first.lon, maxLon = first.lon
        for c in all {
            minLat = min(minLat, c.lat); maxLat = max(maxLat, c.lat)
            minLon = min(minLon, c.lon); maxLon = max(maxLon, c.lon)
        }
        let padding = 1.4, minimumSpan = 0.01
        return Region(
            centerLat: (minLat + maxLat) / 2,
            centerLon: (minLon + maxLon) / 2,
            latSpan: max((maxLat - minLat) * padding, minimumSpan),
            lonSpan: max((maxLon - minLon) * padding, minimumSpan)
        )
    }

    /// `paths` are footpaths and route shapes by leg index (`PlannerModel.legPaths`); a walk without one is a straight line.
    init(journey: Journey, paths: [Int: [Point]] = [:]) {
        var lines: [Line] = []
        var markers: [Marker] = []
        for (index, leg) in journey.legs.enumerated() {
            switch leg {
            case .walk(let w):
                let routed = paths[index]?.map { Coord(lat: $0.lat, lon: $0.lon) }
                lines.append(Line(id: index, coords: routed ?? [Coord(lat: w.from.lat, lon: w.from.lon), Coord(lat: w.to.lat, lon: w.to.lon)],
                                  colorHex: RouteStyle.walkColor, isWalk: true))
            case .transit(let t):
                let path = t.stops.isEmpty ? [t.from, t.to] : t.stops
                let shaped = paths[index]?.map { Coord(lat: $0.lat, lon: $0.lon) }
                lines.append(Line(id: index, coords: shaped ?? path.map { Coord(lat: $0.lat, lon: $0.lon) }, colorHex: RouteStyle.hex(for: t), isWalk: false))
            }
        }
        if let firstLeg = journey.legs.first, let lastLeg = journey.legs.last {
            let start = Self.from(firstLeg), end = Self.to(lastLeg)
            markers.append(Marker(id: 0, name: start.name, coord: Coord(lat: start.lat, lon: start.lon), kind: .start))
            // A change is where one leg ends and the next begins: a stop worth naming on the map.
            for (index, leg) in journey.legs.dropLast().enumerated() {
                let place = Self.to(leg)
                markers.append(Marker(id: index + 1, name: place.name, coord: Coord(lat: place.lat, lon: place.lon), kind: .change))
            }
            markers.append(Marker(id: journey.legs.count, name: end.name, coord: Coord(lat: end.lat, lon: end.lon), kind: .end))
        }
        self.lines = lines
        self.markers = markers
    }

    private static func from(_ leg: Leg) -> Place { switch leg { case .walk(let l): return l.from; case .transit(let l): return l.from } }
    private static func to(_ leg: Leg) -> Place { switch leg { case .walk(let l): return l.to; case .transit(let l): return l.to } }
}
