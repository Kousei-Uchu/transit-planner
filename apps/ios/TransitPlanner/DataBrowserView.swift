import MapKit
import SwiftUI

/// Browse the timetable data: stops, routes, their runs and the overview (M1, v133). The same lookups as the web page /data.html,
/// done by the engine, with live delays and service alerts when a key is saved. Settings has the link.
struct DataBrowserView: View {
    @EnvironmentObject private var model: PlannerModel
    @StateObject private var location = LocationFeed()
    private enum Tab: String, CaseIterable, Identifiable { case stops = "Stops", routes = "Routes", alerts = "Alerts", overview = "Overview"; var id: String { rawValue } }
    private static let modes: [(String, String)] = [("", "All modes"), ("rail", "Trains"), ("metro", "Metro"), ("tram", "Light rail"), ("bus", "Buses"), ("ferry", "Ferries")]

    @State private var tab: Tab = .stops
    @State private var query = ""
    @State private var mode = ""
    @State private var stops: [DataStopRow] = []
    @State private var routes: [DataRouteRow] = []
    @State private var overview: DataOverview?
    @State private var alertList: DataAlertList?
    @State private var effect = ""
    @State private var alertNote: String?
    @State private var nearMe = false
    @State private var problem: String?

    var body: some View {
        List {
            Section {
                Picker("View", selection: $tab) { ForEach(Tab.allCases) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented)
                if tab == .stops || tab == .routes {
                    Picker("Mode", selection: $mode) { ForEach(Self.modes, id: \.0) { Text($0.1).tag($0.0) } }
                }
                if tab == .alerts, let list = alertList, !list.effects.isEmpty {
                    Picker("Effect", selection: $effect) {
                        Text("Any effect").tag("")
                        ForEach(list.effects) { Text($0.label).tag($0.effect) }
                    }
                }
                if tab == .stops {
                    Button { nearMe = true; location.start() } label: { Label(nearMe ? "Finding nearby stops…" : "Stops near me", systemImage: "location") }
                        .disabled(nearMe && !location.denied)
                    if location.denied { Text("Location is off for this app. Search by name instead.").font(.footnote).foregroundStyle(.muted) }
                }
            }
            if let problem { Text(problem).font(.footnote).foregroundStyle(.muted) }
            switch tab {
            case .stops: stopRows
            case .routes: routeRows
            case .alerts: alertRows
            case .overview: overviewRows
            }
        }
        .navigationTitle("Timetable data")
        .searchable(text: $query, prompt: tab == .routes ? "Route number or name" : tab == .alerts ? "Search alerts" : "Stop name or id")
        .task(id: "\(tab.rawValue)|\(query)|\(mode)|\(effect)") { await refresh() }
        .onChange(of: location.fix) { _, fix in
            guard nearMe, let fix else { return }
            nearMe = false
            location.stop()
            Task {
                do { stops = try await model.dataEngine?.dataStopsNear(lat: fix.lat, lon: fix.lon) ?? []; problem = nil }
                catch { problem = "Could not find nearby stops: \(error.localizedDescription)" }
            }
        }
        .onDisappear { location.stop() }
    }

    @ViewBuilder private var stopRows: some View {
        Section(stops.isEmpty ? "Type a stop name or id, or tap Stops near me" : "\(stops.count) stops") {
            ForEach(stops) { row in
                NavigationLink { DataStopView(stop: row) } label: {
                    VStack(alignment: .leading) {
                        Text(row.name).font(.headline)
                        Text([row.modeText, row.meters.map { "\($0) m away" }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.muted)
                    }
                }
            }
        }
    }

    @ViewBuilder private var routeRows: some View {
        Section(routes.isEmpty ? "Type a route number or name, or pick a mode" : "\(routes.count) routes") {
            ForEach(routes) { row in
                NavigationLink { DataRouteView(route: row) } label: {
                    VStack(alignment: .leading) {
                        Text(row.title).font(.headline)
                        Text([row.shortName.isEmpty ? nil : row.longName, row.mode].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.muted)
                    }
                }
            }
        }
    }

    @ViewBuilder private var alertRows: some View {
        if let alertNote { Text(alertNote).font(.footnote).foregroundStyle(.muted) }
        if let list = alertList {
            Section(list.total == 0 ? "No alerts held. Alerts need your key (Settings)." : "\(list.alerts.count) of \(list.total) alerts") {
                ForEach(list.alerts) { alert in
                    DisclosureGroup {
                        DataAlertDetail(alert: alert)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(alert.label).font(.caption).bold().foregroundStyle(alert.severity == "bad" ? Color.red : alert.severity == "warn" ? Color.orange : Color.secondary)
                            Text(alert.header).font(.subheadline)
                        }
                    }
                }
            }
        } else {
            ProgressView("Reading alerts")
        }
    }

    @ViewBuilder private var overviewRows: some View {
        if let o = overview {
            Section("Timetable") {
                LabeledContent("Built", value: o.generatedAt)
                if let c = o.coverage { LabeledContent("Services cover", value: "\(c.from) to \(c.to)") }
                LabeledContent("Stops", value: "\(o.stops)")
                LabeledContent("Routes", value: "\(o.routes)")
                LabeledContent("Patterns", value: "\(o.patterns)")
                LabeledContent("Trips", value: "\(o.trips)")
            }
            Section("By mode") {
                ForEach(o.byMode) { m in LabeledContent(m.mode.capitalized, value: "\(m.routes) routes · \(m.trips) trips · \(m.stops) stops") }
            }
            Section("By feed") {
                ForEach(o.byFeed) { f in LabeledContent(f.feed, value: "\(f.stops) stops · \(f.routes) routes") }
            }
        } else {
            ProgressView("Reading the timetable")
        }
    }

    private func refresh() async {
        guard let engine = model.dataEngine else { problem = "The timetable is not loaded yet."; return }
        problem = nil
        do {
            let m = mode.isEmpty ? nil : mode
            switch tab {
            case .stops:
                if nearMe { return }
                stops = try await engine.dataStops(query: query, mode: m)
            case .routes: routes = try await engine.dataRoutes(query: query, mode: m)
            case .alerts:
                // The alerts feed is fetched when older than 5 minutes (needs the saved key); what is held is shown either way.
                var list = try await engine.dataAlerts(query: query, effect: effect.isEmpty ? nil : effect)
                alertList = list
                if await DataLive.refreshAlerts(engine: engine, feed: list.feed, alertsFetchedAtMs: list.fetchedAtMs, note: { alertNote = $0 }) == true {
                    alertNote = nil
                    list = try await engine.dataAlerts(query: query, effect: effect.isEmpty ? nil : effect)
                    alertList = list
                }
            case .overview: if overview == nil { overview = try await engine.dataOverview() }
            }
        } catch { problem = "Could not read the timetable: \(error.localizedDescription)" }
    }
}

/// One stop: where it is, its routes and the next scheduled departures.
struct DataStopView: View {
    @EnvironmentObject private var model: PlannerModel
    let stop: DataStopRow
    @State private var board: DataStopBoard?
    @State private var date = Date()
    @State private var problem: String?
    @State private var liveNote: String?

    var body: some View {
        List {
            if let problem { Text(problem).font(.footnote).foregroundStyle(.muted) }
            if let liveNote { Text(liveNote).font(.footnote).foregroundStyle(.muted) }
            if let b = board {
                if !b.alerts.isEmpty {
                    Section("Service alerts") { ForEach(b.alerts) { DataAlertRow(alert: $0) } }
                }
                Section {
                    LabeledContent("Modes", value: b.stop.modeText)
                    LabeledContent("Accessibility", value: b.wheelchair)
                    if let parent = b.parent { LabeledContent("Part of", value: parent) }
                    LabeledContent("Position", value: String(format: "%.5f, %.5f", b.lat, b.lon))
                }
                if !b.sites.isEmpty {
                    Section { DataMiniMap(points: b.sites, joined: false).frame(height: 180).listRowInsets(EdgeInsets()) }
                }
                Section("Departures") {
                    DatePicker("Day", selection: $date, displayedComponents: [.date]).environment(\.timeZone, sydney)
                    if b.departures.isEmpty { Text("No scheduled departures from this time on that day.").foregroundStyle(.muted) }
                    ForEach(b.departures) { d in
                        NavigationLink { DataTripView(pattern: d.pattern, trip: d.trip) } label: {
                            HStack {
                                Text(d.time).monospacedDigit().bold()
                                VStack(alignment: .leading) {
                                    Text("\(d.route) to \(d.headsign)")
                                    if !d.liveText.isEmpty { Text(d.liveText).font(.caption).bold().foregroundStyle(d.liveKind == "ok" ? Color.green : d.liveKind == "late" ? Color.orange : Color.red) }
                                    if d.serviceDate != Format.engineTime(date).date { Text("Service day \(d.serviceDate)").font(.caption).foregroundStyle(.muted) }
                                }
                            }
                        }
                    }
                }
                if !b.routes.isEmpty {
                    Section("Routes here") {
                        ForEach(b.routes) { r in NavigationLink(r.title) { DataRouteView(route: r) } }
                    }
                }
                if !b.siblings.isEmpty {
                    Section("Other platforms and stops of this station") {
                        ForEach(b.siblings) { s in NavigationLink(s.name) { DataStopView(stop: s) } }
                    }
                }
            } else if problem == nil {
                ProgressView()
            }
        }
        .navigationTitle(stop.name)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: date) { await load() }
    }

    private func load() async {
        guard let engine = model.dataEngine else { return }
        let now = Format.engineTime(Date())
        let day = Format.engineTime(date)
        // From the current time when looking at today, from the start of the day otherwise.
        let from = day.date == now.date ? now.sec : 0
        do {
            let first = try await engine.dataStop(stop.stop, date: day.date, fromSec: from)
            board = first
            problem = nil
            // Live delays and alerts, only with a saved key; the board above stays on screen if anything fails.
            if let refreshed = await DataLive.refresh(engine: engine, needs: first.live, alertsFetchedAtMs: first.alertsFetchedAtMs, note: { liveNote = $0 }) {
                if refreshed { board = try await engine.dataStop(stop.stop, date: day.date, fromSec: from) }
            }
        } catch { problem = "Could not read this stop: \(error.localizedDescription)" }
    }
}

/// One route: its stopping patterns on a chosen day.
struct DataRouteView: View {
    @EnvironmentObject private var model: PlannerModel
    let route: DataRouteRow
    @State private var page: DataRoutePage?
    @State private var date = Date()
    @State private var problem: String?
    @State private var liveNote: String?

    var body: some View {
        List {
            if let problem { Text(problem).font(.footnote).foregroundStyle(.muted) }
            if let liveNote { Text(liveNote).font(.footnote).foregroundStyle(.muted) }
            if let page, !page.alerts.isEmpty {
                Section("Service alerts") { ForEach(page.alerts) { DataAlertRow(alert: $0) } }
            }
            Section {
                LabeledContent("Mode", value: route.mode.capitalized)
                if !route.longName.isEmpty { LabeledContent("Name", value: route.longName) }
                DatePicker("Day", selection: $date, displayedComponents: [.date]).environment(\.timeZone, sydney)
            }
            if let page {
                if !page.running.isEmpty {
                    Section("On the road now (scheduled)") {
                        ForEach(page.running) { r in
                            NavigationLink { DataTripView(pattern: r.pattern, trip: r.trip) } label: {
                                VStack(alignment: .leading) {
                                    Text("\(r.start) to \(r.headsign)").monospacedDigit()
                                    Text("Arrives \(r.end)").font(.caption).foregroundStyle(.muted)
                                    if !r.liveText.isEmpty { Text(r.liveText).font(.caption).bold().foregroundStyle(r.liveKind == "ok" ? Color.green : r.liveKind == "late" ? Color.orange : Color.red) }
                                }
                            }
                        }
                    }
                }
                Section("Patterns (\(page.patterns.count))") {
                    ForEach(page.patterns) { p in
                        NavigationLink { DataPatternView(pattern: p, title: route.title, date: Format.engineTime(date).date) } label: {
                            VStack(alignment: .leading) {
                                Text("\(p.firstStop) to \(p.lastStop)").font(.headline)
                                Text(summary(p)).font(.caption).foregroundStyle(.muted)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(route.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: date) { await load() }
    }

    private func summary(_ p: DataPatternRow) -> String {
        var parts = ["\(p.stopCount) stops"]
        if let f = p.first, let l = p.last { parts.append("\(p.tripsOnDate) runs, \(f) to \(l)") } else { parts.append("no runs that day") }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        guard let engine = model.dataEngine else { return }
        let now = Format.engineTime(Date())
        let day = Format.engineTime(date).date
        // Runs on the road now are listed only when looking at today.
        let nowSec: Double? = day == now.date ? now.sec : nil
        do {
            let first = try await engine.dataRoute(route.route, date: day, nowSec: nowSec)
            page = first
            problem = nil
            if let refreshed = await DataLive.refresh(engine: engine, needs: first.live, alertsFetchedAtMs: first.alertsFetchedAtMs, note: { liveNote = $0 }), refreshed {
                page = try await engine.dataRoute(route.route, date: day, nowSec: nowSec)
            }
        } catch { problem = "Could not read this route: \(error.localizedDescription)" }
    }
}

/// The runs of one pattern on one day.
struct DataPatternView: View {
    @EnvironmentObject private var model: PlannerModel
    let pattern: DataPatternRow
    let title: String
    let date: String
    @State private var list: DataTripList?
    @State private var problem: String?

    var body: some View {
        List {
            if let problem { Text(problem).font(.footnote).foregroundStyle(.muted) }
            if let list {
                if !list.stops.isEmpty {
                    Section { DataMiniMap(points: list.stops, joined: true, line: list.line).frame(height: 180).listRowInsets(EdgeInsets()) }
                }
                Section("\(list.total) runs on \(date)\(list.total > list.trips.count ? " (first \(list.trips.count))" : "")") {
                    ForEach(list.trips) { t in
                        NavigationLink { DataTripView(pattern: t.pattern, trip: t.trip) } label: {
                            Text("\(t.start) to \(t.end)").monospacedDigit()
                        }
                    }
                }
            } else if problem == nil {
                ProgressView()
            }
        }
        .navigationTitle("\(title) to \(pattern.lastStop)")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard let engine = model.dataEngine else { return }
            await model.loadShapesIfNeeded()
            do { list = try await engine.dataPatternTrips(pattern.pattern, date: date) }
            catch { problem = "Could not read these runs: \(error.localizedDescription)" }
        }
    }
}

/// One run: every stop with its scheduled times, and the days it runs.
struct DataTripView: View {
    @EnvironmentObject private var model: PlannerModel
    let pattern: Int
    let trip: Int
    @State private var page: DataTripPage?
    @State private var problem: String?

    var body: some View {
        List {
            if let problem { Text(problem).font(.footnote).foregroundStyle(.muted) }
            if let page {
                Section {
                    LabeledContent("Trip", value: page.tripId)
                    if let s = page.service {
                        LabeledContent("Runs", value: s.days)
                        LabeledContent("From", value: "\(s.from) to \(s.to)")
                        if s.extraDays > 0 { LabeledContent("Extra days", value: "\(s.extraDays)") }
                        if s.removedDays > 0 { LabeledContent("Days removed", value: "\(s.removedDays)") }
                    }
                }
                Section { DataMiniMap(points: page.stops.map { DataSite(name: $0.name, lat: $0.lat, lon: $0.lon) }, joined: true, line: page.line).frame(height: 180).listRowInsets(EdgeInsets()) }
                Section("Stops") {
                    ForEach(page.stops) { s in
                        NavigationLink { DataStopView(stop: DataStopRow(stop: s.stop, id_: "", name: s.name, modes: [], patterns: 0, meters: nil)) } label: {
                            HStack {
                                Text(s.depart).monospacedDigit().bold()
                                Text(s.name)
                                if s.arrive != s.depart { Spacer(); Text("arr \(s.arrive)").font(.caption).foregroundStyle(.muted) }
                            }
                        }
                    }
                }
            } else if problem == nil {
                ProgressView()
            }
        }
        .navigationTitle(page?.route.title ?? "Run")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard let engine = model.dataEngine else { return }
            await model.loadShapesIfNeeded()
            do { page = try await engine.dataTrip(pattern: pattern, trip: trip) }
            catch { problem = "Could not read this run: \(error.localizedDescription)" }
        }
    }
}

/// One service alert as text: what it does, the headline, the detail and a link.
struct DataAlertRow: View {
    let alert: DataAlert
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(alert.label).font(.caption).bold().foregroundStyle(alert.severity == "bad" ? Color.red : alert.severity == "warn" ? Color.orange : Color.secondary)
            Text(alert.header).font(.subheadline)
            if let d = alert.description, !d.isEmpty { Text(d).font(.footnote).foregroundStyle(.muted) }
            if let u = alert.url, let url = URL(string: u), url.scheme == "https" || url.scheme == "http" { Link("More information", destination: url).font(.footnote) }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Downloads live information for the data browser (v134). Needs the saved key; without one nothing is fetched and nothing is said.
@MainActor
enum DataLive {
    /// Fetches the trip-updates feeds for the stop board and the alerts feed when due. Returns nil when there is no key (nothing tried),
    /// true when something new was loaded (the page should be read again), false when nothing could be loaded.
    static func refresh(engine: EngineBridge, needs: DataLiveNeeds, alertsFetchedAtMs: Double, note: (String?) -> Void) async -> Bool? {
        guard let key = KeyStore.load() else { return nil }
        var loaded = 0
        var problems = 0
        for feed in needs.feeds where needs.tripCount > 0 {
            do {
                let bytes = try await LiveClient().fetch(path: feed.path, key: key)
                _ = try await engine.loadBrowseLiveFeed(bytes, fetchedAt: Date())
                loaded += 1
            } catch LiveError.rejected {
                note(LiveError.rejected.localizedDescription)
                return false
            } catch { problems += 1 }
        }
        if let alerts = await refreshAlerts(engine: engine, feed: needs.alerts, alertsFetchedAtMs: alertsFetchedAtMs, note: { _ in }) { if alerts { loaded += 1 } } else { problems += 1 }
        if loaded == 0 { note(problems > 0 ? "Live information could not be fetched. Showing the timetable." : nil); return false }
        note(problems > 0 ? "Some live information could not be fetched." : nil)
        return true
    }

    /// The alerts feed, fetched only when older than `PlannerModel.alertsMaxAgeSec`. Nil with no key, true when a new copy was loaded, false when it was not needed or failed.
    static func refreshAlerts(engine: EngineBridge, feed: DataFeedRef, alertsFetchedAtMs: Double, note: (String?) -> Void) async -> Bool? {
        guard let key = KeyStore.load() else { return nil }
        guard PlannerModel.alertsDue(lastFetchedMs: alertsFetchedAtMs, now: Date()) else { return false }
        do {
            let bytes = try await LiveClient().fetch(path: feed.path, key: key)
            _ = try await engine.loadAlertsFeed(bytes, fetchedAt: Date())
            return true
        } catch LiveError.rejected {
            note(LiveError.rejected.localizedDescription)
            return false
        } catch {
            note("Alerts could not be fetched.")
            return false
        }
    }
}

/// An alert opened out: when it is active, the link, and the routes, stops and runs it names.
struct DataAlertDetail: View {
    let alert: DataAlertFull
    private static let format: DateFormatter = {
        let f = DateFormatter()
        f.timeZone = sydney
        f.locale = Locale(identifier: "en_AU")
        f.dateFormat = "EEE d MMM HH:mm"
        return f
    }()

    private func at(_ sec: Double) -> String { Self.format.string(from: Date(timeIntervalSince1970: sec)) }

    private var periodText: String {
        if alert.periods.isEmpty { return "Always active" }
        return alert.periods.map { p -> String in
            let start = p.first ?? nil, end = p.count > 1 ? p[1] : nil
            switch (start, end) {
            case (nil, nil): return "Always active"
            case (nil, let e?): return "Until \(at(e))"
            case (let s?, nil): return "From \(at(s))"
            case (let s?, let e?): return "\(at(s)) to \(at(e))"
            }
        }.joined(separator: "; ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(periodText).font(.caption).foregroundStyle(.muted)
            if let d = alert.description, !d.isEmpty { Text(d).font(.footnote) }
            if let u = alert.url, let url = URL(string: u), url.scheme == "https" || url.scheme == "http" { Link("More information", destination: url).font(.footnote) }
            ForEach(alert.routes) { r in NavigationLink("Route \(r.title)") { DataRouteView(route: r) }.font(.footnote) }
            ForEach(alert.stops) { s in NavigationLink(s.name) { DataStopView(stop: DataStopRow(stop: s.stop, id_: "", name: s.name, modes: s.modes, patterns: 0, meters: nil)) }.font(.footnote) }
            if alert.moreStops > 0 { Text("and \(alert.moreStops) more stops").font(.caption).foregroundStyle(.muted) }
            if !alert.runs.isEmpty { Text("Runs: \(alert.runs.joined(separator: ", "))").font(.caption).foregroundStyle(.muted) }
            Text("Alert id \(alert.id)").font(.caption2).foregroundStyle(.muted)
        }
    }
}

/// A small map of some named stops, fitted to what it shows; `joined` draws a line through them in order.
struct DataMiniMap: View {
    let points: [DataSite]
    let joined: Bool
    /// The route's real path; when empty, `joined` joins the points themselves.
    var line: [Point] = []

    private var coords: [CLLocationCoordinate2D] { points.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) } }

    private var path: [CLLocationCoordinate2D] { line.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) } }

    private var region: MKCoordinateRegion {
        let lats = points.map(\.lat) + line.map(\.lat), lons = points.map(\.lon) + line.map(\.lon)
        guard let minLat = lats.min(), let maxLat = lats.max(), let minLon = lons.min(), let maxLon = lons.max() else { return MKCoordinateRegion() }
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2),
            span: MKCoordinateSpan(latitudeDelta: max((maxLat - minLat) * 1.4, 0.004), longitudeDelta: max((maxLon - minLon) * 1.4, 0.004)))
    }

    var body: some View {
        Map(initialPosition: .region(region)) {
            if joined && coords.count > 1 { MapPolyline(coordinates: path.count > 1 ? path : coords).stroke(.blue, lineWidth: 3) }
            ForEach(points) { p in
                Marker(points.count <= 12 ? p.name : "", coordinate: CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon))
            }
        }
        .accessibilityLabel("Map of \(points.count) stops")
    }
}
