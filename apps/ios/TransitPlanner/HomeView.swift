import MapKit
import SwiftUI

/// The map-first front door (v207): search, preview the route, Go. Everything else is behind the menu.
struct HomeView: View {
    enum Mode: String, CaseIterable { case transit = "Transit", drive = "Drive" }
    enum Extra: Hashable { case options, drive, cycle, boat }

    @EnvironmentObject private var model: PlannerModel
    @StateObject private var location = LocationFeed()
    @AppStorage("licence") private var licence = ""
    @State private var camera: MapCameraPosition = .userLocation(fallback: .region(MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: -33.87, longitude: 151.21), latitudinalMeters: 12000, longitudinalMeters: 12000)))
    @State private var mode = Mode.transit
    @State private var start: PlaceHit?
    @State private var destination: PlaceHit?
    @State private var drive: DriveResult?
    @State private var busy = false
    @State private var problem: String?
    @State private var canDownload = false
    @State private var downloading: String?
    @State private var searchingStart = false
    @State private var searching = false
    @State private var extra: Extra?
    @State private var showSettings = false
    @State private var showSaved = false
    @State private var guiding = false
    @State private var disclaimer: String?
    @State private var confirmPlates = false
    @State private var recents = RecentPlaces.load()

    private var origin: PlaceHit? {
        start ?? location.fix.map { PlaceHit(name: "My location", lat: $0.lat, lon: $0.lon, modes: [], stopCount: 0) }
    }

    var body: some View {
        Map(position: $camera) {
            UserAnnotation()
            if let destination {
                Marker(destination.name, coordinate: CLLocationCoordinate2D(latitude: destination.lat, longitude: destination.lon))
            }
            if mode == .drive, let path = drive?.path {
                MapPolyline(coordinates: path.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                    .stroke(Theme.brand, style: StrokeStyle(lineWidth: 7, lineCap: .round, lineJoin: .round))
            }
            if mode == .transit, destination != nil, let journey = model.journeys.first {
                ForEach(JourneyGeometry(journey: journey).lines) { line in
                    MapPolyline(coordinates: line.coords.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) })
                        .stroke(Color(hex: line.colorHex), style: StrokeStyle(lineWidth: line.isWalk ? 4 : 7, lineCap: .round, dash: line.isWalk ? [2, 7] : []))
                }
            }
        }
        .mapControls {
            MapUserLocationButton()
            MapCompass()
        }
        .safeAreaInset(edge: .top) { searchBar }
        .safeAreaInset(edge: .bottom) { panel }
        .toolbar(.hidden, for: .navigationBar)
        .modifier(NavigationResumeInset())
        .onAppear { location.start() }
        .onDisappear { location.stop() }
        // One position is enough for planning; the map keeps its own blue dot.
        .onChange(of: location.fix) { _, fix in if fix != nil { location.stop() } }
        .onChange(of: mode) { Task { await plan() } }
        .sheet(isPresented: $searching) {
            PlaceSearchSheet(prompt: searchingStart ? "Start from" : "Where to?", recents: recents) { hit in
                if searchingStart {
                    start = hit
                } else {
                    destination = hit
                    recents = RecentPlaces.add(hit)
                }
                Task { await plan() }
            }
            .environmentObject(model)
        }
        .sheet(isPresented: $showSettings) { SettingsView() }
        .sheet(isPresented: $showSaved) { SavedTripsView() }
        .navigationDestination(item: $extra) { screen in
            switch screen {
            case .options: PlannerView()
            case .drive: DriveScreen(from: origin, to: destination)
            case .cycle: CycleScreen(from: destination == nil ? nil : origin, to: destination)
            case .boat: BoatScreen(to: destination)
            }
        }
        .navigationDestination(isPresented: $guiding) {
            if let drive, let destination {
                DriveGuideScreen(drive: drive, to: destination, avoid: [:], licence: licence.isEmpty ? nil : licence).environmentObject(model)
            }
        }
        // The full planner has its own cover, so this one stands aside while it is open.
        .fullScreenCover(isPresented: Binding(get: { model.showNavigation && extra != .options }, set: { model.showNavigation = $0 })) {
            if let session = model.session { NavigationScreen(session: session).environmentObject(model) }
        }
        .alert("L and P plates", isPresented: $confirmPlates) {
            Button("I am a passenger") { guiding = true }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(disclaimer ?? "")
        }
    }

    private var searchBar: some View {
        HStack(spacing: 10) {
            Button {
                searchingStart = false
                searching = true
            } label: {
                Label(destination?.name ?? "Where to?", systemImage: "magnifyingglass")
                    .font(.title3.weight(.semibold))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            }
            .foregroundStyle(.primary)
            .accessibilityIdentifier("whereTo")
            if destination != nil {
                Button {
                    destination = nil
                    drive = nil
                    problem = nil
                    camera = .userLocation(fallback: .automatic)
                } label: { Image(systemName: "xmark.circle.fill").font(.title2).frame(width: 44, height: 44) }
                .accessibilityLabel("Clear destination")
            }
            Menu {
                Button("Saved trips", systemImage: "bookmark") { showSaved = true }
                Button("All trip options", systemImage: "slider.horizontal.3") { extra = .options }
                Button("Cycling", systemImage: "bicycle") { extra = .cycle }
                Button("Boating", systemImage: "sailboat") { extra = .boat }
                Button("Settings", systemImage: "gearshape") { showSettings = true }
            } label: {
                Image(systemName: "line.3.horizontal").font(.title2).frame(width: 44, height: 44)
            }
            .accessibilityLabel("Menu")
        }
        .padding(.horizontal, 14)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .padding(.horizontal, 12)
    }

    @ViewBuilder private var panel: some View {
        VStack(alignment: .leading, spacing: 10) {
            if case .failed(let message) = model.status {
                Text("Could not start: \(message)").foregroundStyle(.red)
            } else if case .loading = model.status {
                HStack { ProgressView(); Text("Loading the timetable") }
            } else if destination != nil {
                preview
            } else if recents.isEmpty {
                Text("Search for a station, address or place.").foregroundStyle(.muted)
            } else {
                ForEach(recents.prefix(3), id: \.self) { recent in
                    Button {
                        destination = recent.hit
                        Task { await plan() }
                    } label: {
                        Label(recent.name, systemImage: "clock.arrow.circlepath").lineLimit(1).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .foregroundStyle(.primary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .padding(.horizontal, 8)
    }

    @ViewBuilder private var preview: some View {
        Button {
            searchingStart = true
            searching = true
        } label: {
            Label("From \(origin?.name ?? "choose a start")", systemImage: "circle.circle").lineLimit(1).frame(minHeight: 32)
        }
        Picker("Travel by", selection: $mode) {
            ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
        }
        .pickerStyle(.segmented)
        if let downloading {
            HStack { ProgressView(); Text(downloading) }
        } else if busy {
            HStack { ProgressView(); Text("Finding routes") }
        } else if let problem {
            Text(problem).foregroundStyle(.orange)
            if mode == .drive, canDownload {
                Button("Download roads for this trip") { Task { await download() } }.buttonStyle(PrimaryButtonStyle())
                Text("Asks the public OpenStreetMap server for the roads along the way, which tells it roughly where you are going.")
                    .font(.footnote).foregroundStyle(.muted)
            } else {
                Button("Try again") { Task { await plan() } }
            }
        } else if mode == .drive, let drive, let seconds = drive.seconds {
            HStack(alignment: .firstTextBaseline) {
                Text(Format.duration(seconds)).font(.timeStyle(.largeTitle))
                Text(String(format: "%.1f km", (drive.metres ?? 0) / 1000)).foregroundStyle(.muted)
            }
            if (drive.tolledMetres ?? 0) > 0 { Text("Uses toll roads").font(.subheadline) }
            Text("Traffic is a rough figure. Closures are checked under Options.").font(.footnote).foregroundStyle(.muted)
            Button("Go") { Task { await go() } }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("goButton")
            Button("Options, tolls and car parks") { extra = .drive }.frame(maxWidth: .infinity, minHeight: 36)
        } else if mode == .transit, !model.journeys.isEmpty {
            // One journey is shown as it is, so the panel is only as tall as its card (v214).
            if model.journeys.count == 1 {
                journeyCards
            } else {
                ScrollView { journeyCards }.frame(height: 260)
            }
        } else if origin == nil {
            Text(location.denied ? "Location is off. Choose where you are starting from." : "Finding where you are. You can also choose a start.").foregroundStyle(.muted)
        } else if mode == .transit, let message = model.message {
            Text(message).foregroundStyle(.orange)
        } else {
            Button("Show routes") { Task { await plan() } }.buttonStyle(PrimaryButtonStyle())
        }
    }

    private var journeyCards: some View {
        VStack(spacing: 8) {
            ForEach(Array(model.journeys.enumerated()), id: \.offset) { index, journey in
                let fare = model.fares.indices.contains(index) ? model.fares[index] : nil
                NavigationLink { JourneyView(journey: journey, fare: fare, liveIndex: index) } label: {
                    JourneyRow(journey: journey, fare: fare, live: model.liveSummary(at: index)).card(padding: 12)
                }
                .foregroundStyle(.primary)
                .accessibilityIdentifier("journeyCard-\(index)")
            }
        }
    }

    private func plan() async {
        drive = nil
        problem = nil
        canDownload = false
        guard case .ready = model.status, let from = origin, let to = destination else { return }
        busy = true
        defer { busy = false }
        camera = .automatic
        if mode == .transit {
            model.tripMode = .single
            model.from = from
            model.to = to
            model.when = Date()
            await model.plan()
            return
        }
        do {
            let found = try await model.planDrive(request(from, to))
            // The choice may have moved on while this was planning.
            guard destination == to, mode == .drive else { return }
            model.driveReplaced = true
            if found.found { drive = found } else {
                problem = "No driving route on the roads this app has."
                canDownload = true
            }
        } catch {
            problem = "Could not plan: \(error.localizedDescription)"
        }
    }

    private func download() async {
        guard let from = origin, let to = destination else { return }
        downloading = "Getting roads"
        defer { downloading = nil }
        do {
            try await model.downloadRoads(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon)) { done, all in
                downloading = done < all ? "Getting roads, \(done) of \(all)" : "Building the road map"
            }
            downloading = nil
            await plan()
        } catch {
            problem = error.localizedDescription
        }
    }

    private func request(_ from: PlaceHit, _ to: PlaceHit) -> DriveRequest {
        DriveRequest(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon), licence: licence.isEmpty ? nil : licence)
    }

    /// Plans again so guidance follows this route, then shows the L and P notice if it applies.
    private func go() async {
        guard let from = origin, let to = destination else { return }
        do {
            let planned = try await model.planDrive(request(from, to))
            guard planned.found else { problem = "No driving route found."; return }
            disclaimer = licence.isEmpty ? nil : try await model.licenceInfo(licence, seconds: planned.seconds ?? 0).disclaimer
            drive = planned
            if disclaimer == nil { guiding = true } else { confirmPlates = true }
        } catch {
            problem = "Could not start: \(error.localizedDescription)"
        }
    }
}

struct RecentPlace: Codable, Hashable {
    var name: String
    var lat: Double
    var lon: Double
    var hit: PlaceHit { PlaceHit(name: name, lat: lat, lon: lon, modes: [], stopCount: 0) }
}

/// The last few destinations, kept on this phone.
enum RecentPlaces {
    static func load() -> [RecentPlace] {
        (UserDefaults.standard.data(forKey: "recentPlaces")).flatMap { try? JSONDecoder().decode([RecentPlace].self, from: $0) } ?? []
    }

    static func add(_ hit: PlaceHit) -> [RecentPlace] {
        let new = RecentPlace(name: hit.name, lat: hit.lat, lon: hit.lon)
        let list = Array(([new] + load().filter { $0.name != new.name }).prefix(8))
        if let data = try? JSONEncoder().encode(list) { UserDefaults.standard.set(data, forKey: "recentPlaces") }
        return list
    }
}

struct PlaceSearchSheet: View {
    let prompt: String
    let recents: [RecentPlace]
    let choose: (PlaceHit) -> Void
    @EnvironmentObject private var model: PlannerModel
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var hits: [PlaceHit] = []
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            List {
                Section { TextField(prompt, text: $text).focused($focused).autocorrectionDisabled().font(.title3) }
                ForEach(text.isEmpty ? recents.map(\.hit) : hits) { hit in
                    Button {
                        choose(hit)
                        dismiss()
                    } label: {
                        Label {
                            VStack(alignment: .leading) {
                                Text(hit.name)
                                if let detail = hit.detail { Text(detail).font(.footnote).foregroundStyle(.muted) }
                            }
                        } icon: { Image(systemName: hit.kind.symbol) }
                    }
                    .foregroundStyle(.primary)
                    .accessibilityIdentifier("searchHit")
                }
            }
            .navigationTitle(prompt)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .onAppear { focused = true }
            .task(id: text) {
                hits = []
                try? await Task.sleep(for: .milliseconds(300))
                if Task.isCancelled { return }
                let stops = await model.search(text)
                if Task.isCancelled { return }
                // The station stands for its platforms.
                let places = stops.filter { !$0.name.contains(" Platform ") }
                hits = Array((places.isEmpty ? stops : places).prefix(6))
                let others = await PlaceLookup.apple(text)
                if !Task.isCancelled { hits += others }
            }
        }
    }
}
