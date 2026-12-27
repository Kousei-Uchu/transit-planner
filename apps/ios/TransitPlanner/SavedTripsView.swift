import SwiftUI

/// The saved trips (M15, docs/saved-trips.md). Opening one plans it again, live; the saved journey is only a starting point.
/// Everything stays on this iPhone and is not synced to the web app.
struct SavedTripsView: View {
    @EnvironmentObject private var model: PlannerModel
    @Environment(\.dismiss) private var dismiss
    @State private var renaming: SavedRow?
    @State private var newName = ""
    @State private var chosen: SavedRow?

    var body: some View {
        NavigationStack {
            List {
                if model.savedRows.isEmpty {
                    VStack(spacing: 10) {
                        ZStack {
                            Circle().fill(Theme.brand.opacity(0.12)).frame(width: 84, height: 84)
                            Image(systemName: "bookmark.fill").font(.system(size: 34)).foregroundStyle(Theme.brand)
                        }
                        .accessibilityHidden(true)
                        Text("No saved trips yet").font(.system(.title3, design: .rounded).weight(.bold))
                        Text("Open a journey and tap Save. Saved trips are kept on this iPhone only.")
                            .font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement(children: .combine)
                    .cardRow(vertical: 40)
                } else {
                    Section {
                        ForEach(model.savedRows) { row in
                            Button { chosen = row } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "bookmark.fill")
                                        .font(.callout).foregroundStyle(.white)
                                        .frame(width: 36, height: 36)
                                        .background(Theme.brand.gradient, in: Circle())
                                        .accessibilityHidden(true)
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(row.name).font(.headline)
                                        // v119: a trip named after its own route ("A to B") repeated that route on the next line.
                                        if row.name != "\(row.origin) to \(row.destination)" {
                                            Text("\(row.origin) to \(row.destination)").font(.subheadline).foregroundStyle(.muted).lineLimit(1)
                                        }
                                        Text(row.line).font(.footnote).foregroundStyle(.muted).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .swipeActions {
                                Button(role: .destructive) { Task { await model.removeSaved(row) } } label: { Label("Delete", systemImage: "trash") }
                                Button { renaming = row; newName = row.name } label: { Label("Rename", systemImage: "pencil") }.tint(.blue)
                            }
                        }
                    } footer: {
                        Text("Tap a trip to plan it again. The times shown are as it was planned; the new search uses today's timetable and live delays.")
                    }
                }
                if let problem = model.savedProblem { Section { Text(problem).foregroundStyle(.orange) } }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.page)
            .accessibilityIdentifier("savedList")
            .navigationTitle("Saved trips")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .confirmationDialog(chosen?.name ?? "", isPresented: Binding(get: { chosen != nil }, set: { if !$0 { chosen = nil } }), titleVisibility: .visible) {
                if let row = chosen {
                    Button("Plan again, leaving now") { open(row, .now) }
                    Button("Plan again, at the saved time today") { open(row, .sameTime) }
                }
            }
            .alert("Rename trip", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Name", text: $newName)
                Button("Save") { if let row = renaming { Task { await model.renameSaved(row, to: newName) } } }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    private func open(_ row: SavedRow, _ when: ReplanWhen) {
        dismiss()
        Task { await model.openSaved(row, when: when) }
    }
}
