import SwiftUI

struct BrowseFeeds: Decodable { struct Feed: Decodable { var id: String; var path: String }; var feeds: [Feed] }
struct BrowseResult: Decodable {
    struct Row: Decodable, Identifiable { var tripId: String; var title: String; var detail: String; var stale: Bool; var id: String { tripId } }
    var total: Int
    var matches: Int
    var vehicles: [Row]
    var notes: [Note]
}

/// Every live vehicle and every note, with one search box (M5a, v125).
struct VehicleBrowserView: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var query = ""
    @State private var result: BrowseResult?
    @State private var problem: String?
    @State private var loading = true

    var body: some View {
        List {
            if loading { ProgressView("Fetching vehicles") }
            if let problem { Text(problem).font(.footnote).foregroundStyle(.muted) }
            if let result {
                if !result.notes.isEmpty {
                    Section("Your notes") {
                        ForEach(result.notes, id: \.id) { note in
                            VStack(alignment: .leading) {
                                Text(note.text)
                                Text(note.key).font(.caption).foregroundStyle(.muted)
                            }
                        }
                    }
                }
                Section("Vehicles: \(result.matches) of \(result.total)") {
                    ForEach(result.vehicles) { row in
                        VStack(alignment: .leading) {
                            Text(row.title).font(.headline)
                            Text(row.stale ? "\(row.detail) · old position" : row.detail).font(.caption).foregroundStyle(.muted)
                        }
                    }
                }
            }
        }
        .navigationTitle("Vehicles and notes")
        .searchable(text: $query, prompt: "Route, set, stop or note")
        .task {
            problem = await model.fetchAllVehicles()
            loading = false
            result = await model.browseVehicles(query)
        }
        .onChange(of: query) { _, _ in Task { result = await model.browseVehicles(query) } }
    }
}
