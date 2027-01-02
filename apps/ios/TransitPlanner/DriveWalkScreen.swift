import MapKit
import SwiftUI

/// Park near the destination and walk the rest (v200), quickest combined trip first. Car parks come from
/// OpenStreetMap, with TfNSW Park&Ride ones when a key is set. No prices, booking or opening hours.
struct DriveWalkScreen: View {
    let from: PlaceHit
    let to: PlaceHit
    let avoid: [String: String]
    let licence: String?
    @EnvironmentObject private var model: PlannerModel
    @State private var options: [DriveWalkResult.Option] = []
    @State private var chosen: DriveWalkResult.Option?
    @State private var message: String? = "Looking for car parks..."
    @State private var camera: MapCameraPosition = .automatic
    @State private var drive: DriveResult?
    @State private var park: PlaceHit?
    @State private var disclaimer: String?
    @State private var confirmPlates = false
    @State private var guiding = false
    @State private var guidedWalk: WalkGuidable.Walk?

    var body: some View {
        List {
            if let chosen {
                Section {
                    Map(position: $camera) {
                        MapPolyline(coordinates: chosen.drivePath.map(at)).stroke(.blue, lineWidth: 4)
                        MapPolyline(coordinates: chosen.walkPath.map(at)).stroke(.green, style: StrokeStyle(lineWidth: 4, dash: [2, 7]))
                        Marker(name(chosen), systemImage: "parkingsign", coordinate: CLLocationCoordinate2D(latitude: chosen.lat, longitude: chosen.lon))
                        Marker(to.name, coordinate: CLLocationCoordinate2D(latitude: to.lat, longitude: to.lon))
                    }
                    .frame(height: 260)
                    .listRowInsets(EdgeInsets())
                    Button("Start driving to this car park") { Task { await start(chosen) } }
                        .accessibilityIdentifier("driveWalkStartButton")
                    // Also here, because arrival is not always noticed inside a car park.
                    if model.walkGraphLoaded {
                        Button("Walking directions from this car park") { guidedWalk = walk(from: chosen) }
                    }
                }
            }
            Section {
                if let message { Text(message).foregroundStyle(.secondary) }
                ForEach(options, id: \.self) { option in
                    Button { chosen = option; camera = .automatic } label: { row(option) }
                        .foregroundStyle(.primary)
                }
            } footer: {
                Text("Times include \(minutes(options.first?.parkSec ?? 180)) min to park. Traffic is a rough figure. Prices, opening hours and free spaces are not checked, so read the signs. Car parks: OpenStreetMap contributors.")
            }
        }
        .fullScreenCover(item: $guidedWalk) { walk in
            WalkGuideScreen(walk: walk, journeyIndex: -1).environmentObject(model)
        }
        .navigationTitle("Drive then walk")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .navigationDestination(isPresented: $guiding) {
            if let drive, let park {
                DriveGuideScreen(drive: drive, to: park, avoid: avoid, licence: licence,
                                 walkAfter: model.walkGraphLoaded ? chosen.map { walk(from: $0) } : nil)
                    .environmentObject(model)
            }
        }
        .alert("L and P plates", isPresented: $confirmPlates) {
            Button("I am a passenger") { guiding = true }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(disclaimer ?? "")
        }
    }

    /// The walk from a car park to the destination, for the walking guidance screen.
    private func walk(from option: DriveWalkResult.Option) -> WalkGuidable.Walk {
        WalkGuidable.Walk(legIndex: 0, distanceM: option.walkM,
                          from: Place(name: name(option), lat: option.lat, lon: option.lon),
                          to: Place(name: to.name, lat: to.lat, lon: to.lon))
    }

    private func row(_ option: DriveWalkResult.Option) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(name(option)).font(.headline)
                Spacer()
                Text("\(minutes(option.totalSec)) min").font(.headline)
                if option == chosen { Image(systemName: "checkmark").foregroundStyle(.blue) }
            }
            Text("Drive \(minutes(option.driveSec)) min, walk \(minutes(option.walkSec)) min (\(Int(option.walkM.rounded())) m\(option.walkEstimated ? ", estimated" : ""))")
                .font(.subheadline)
            Text(details(option)).font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func details(_ option: DriveWalkResult.Option) -> String {
        var parts = [option.fee == nil ? "Fee not recorded" : option.fee == true ? "Paid" : "Free"]
        if option.station == true { parts.append("Park&Ride") }
        if let spaces = option.spaces { parts.append("\(spaces) spaces in all") }
        if option.tolledM > 0 { parts.append("uses toll roads") }
        return parts.joined(separator: ", ")
    }

    private func name(_ option: DriveWalkResult.Option) -> String { option.name ?? "Unnamed car park" }
    private func minutes(_ seconds: Double) -> Int { max(1, Int((seconds / 60).rounded())) }
    private func at(_ point: DriveRequest.Point) -> CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: point.lat, longitude: point.lon) }

    private func load() async {
        guard options.isEmpty else { return }
        // Station car parks need a key and the network; without them the map's car parks are still offered.
        let stations = (try? await model.parking(near: .init(lat: to.lat, lon: to.lon)))?.options ?? []
        let request = DriveWalkRequest(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon),
                                       licence: licence, avoid: avoid.isEmpty ? nil : avoid,
                                       stations: stations.map { .init(name: $0.name, lat: $0.lat, lon: $0.lon) })
        do {
            let found = try await model.driveThenWalk(request)
            options = found.options
            chosen = found.options.first
            message = found.found ? nil
                : found.reason == "no-car-park" ? "No car park within 1.2 km of the destination is on file." : "No driving route to a nearby car park was found."
        } catch {
            message = "Could not plan: \(error.localizedDescription)"
        }
    }

    /// Plans the drive to the car park, which guidance then follows, with the same L and P notice as the driving screen.
    private func start(_ option: DriveWalkResult.Option) async {
        let target = PlaceHit(name: name(option), lat: option.lat, lon: option.lon, modes: [], stopCount: 0)
        do {
            let planned = try await model.planDrive(DriveRequest(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: option.lat, lon: option.lon),
                                                                 licence: licence, avoid: avoid.isEmpty ? nil : avoid))
            guard planned.found else {
                message = "No driving route to that car park was found."
                return
            }
            if let licence { disclaimer = try await model.licenceInfo(licence, seconds: planned.seconds ?? 0).disclaimer }
            model.driveReplaced = true
            drive = planned
            park = target
            if disclaimer == nil { guiding = true } else { confirmPlates = true }
        } catch {
            message = "Could not plan: \(error.localizedDescription)"
        }
    }
}
