import MapKit
import SwiftUI

/// Areas to keep away from and streets to favour (v203), kept on this phone and used for every drive.
struct DrivePlaces: Codable, Equatable {
    var areas: [DriveArea] = []
    var streets: [String] = []

    static func load() -> DrivePlaces {
        guard let data = UserDefaults.standard.data(forKey: "drivePlaces"),
              let saved = try? JSONDecoder().decode(DrivePlaces.self, from: data) else { return DrivePlaces() }
        return saved
    }

    func save() {
        if let data = try? JSONEncoder().encode(self) { UserDefaults.standard.set(data, forKey: "drivePlaces") }
    }
}

struct DrivePlacesScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var places = DrivePlaces.load()
    @State private var radius = 300.0
    @State private var never = false
    @State private var street = ""
    @State private var camera: MapCameraPosition = .region(MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: -33.87, longitude: 151.21), latitudinalMeters: 8000, longitudinalMeters: 8000))

    var body: some View {
        List {
            Section {
                MapReader { proxy in
                    Map(position: $camera) {
                        ForEach(places.areas, id: \.self) { area in
                            MapCircle(center: CLLocationCoordinate2D(latitude: area.lat, longitude: area.lon), radius: area.radiusMetres)
                                .foregroundStyle((area.strength == "never" ? Color.red : Color.orange).opacity(0.3))
                        }
                    }
                    .onTapGesture { point in
                        guard let at = proxy.convert(point, from: .local) else { return }
                        places.areas.append(DriveArea(lat: at.latitude, lon: at.longitude, radiusMetres: radius, strength: never ? "never" : "avoid"))
                    }
                }
                .frame(height: 260)
                .listRowInsets(EdgeInsets())
                Picker("Size", selection: $radius) {
                    Text("150 m").tag(150.0)
                    Text("300 m").tag(300.0)
                    Text("1 km").tag(1000.0)
                }
                .pickerStyle(.segmented)
                Toggle("Never drive through", isOn: $never)
            } header: {
                Text("Areas to avoid")
            } footer: {
                Text("Tap the map to add one. Red is never, orange is only if there is no reasonable way round.")
            }
            if !places.areas.isEmpty {
                Section("Saved areas (swipe to remove)") {
                    ForEach(Array(places.areas.enumerated()), id: \.offset) { index, area in
                        Button("Area \(index + 1): \(Int(area.radiusMetres)) m, \(area.strength == "never" ? "never" : "avoid")") {
                            camera = .region(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: area.lat, longitude: area.lon),
                                                                latitudinalMeters: 3000, longitudinalMeters: 3000))
                        }
                    }
                    .onDelete { places.areas.remove(atOffsets: $0) }
                }
            }
            Section {
                ForEach(places.streets, id: \.self) { Text($0) }
                    .onDelete { places.streets.remove(atOffsets: $0) }
                HStack {
                    TextField("Street name", text: $street).onSubmit(addStreet)
                    Button("Add", action: addStreet).disabled(street.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            } header: {
                Text("Streets to prefer")
            } footer: {
                Text("Type the name as on the sign, for example Parramatta Road. Every street with that name is favoured a little.")
            }
        }
        .navigationTitle("Places")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: places) { _, changed in
            changed.save()
            // The driving screen plans again when it comes back.
            model.driveReplaced = true
        }
    }

    private func addStreet() {
        let name = street.trimmingCharacters(in: .whitespaces)
        if !name.isEmpty, !places.streets.contains(name) { places.streets.append(name) }
        street = ""
    }
}
