import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The vehicle on each transit leg of a journey, what the live feed says about it, and the traveller's own notes (M5a, docs/vehicle-features.md).
/// The words and rules come from the engine (the same TypeScript as the web panel). A fact the feed did not send is left out, and every
/// fact says where it came from. Notes stay on this iPhone.
struct VehicleNotesSection: View {
    @EnvironmentObject private var model: PlannerModel
    let index: Int
    let snapshot: VehicleSnapshot?
    let problem: String?
    /// Asks the screen to rebuild the snapshot (after a typed set number or a changed note), without downloading again.
    let reload: () async -> Void

    @State private var editor: NoteEditorSubject?

    var body: some View {
        if let snapshot, !snapshot.legs.isEmpty {
            Section {
                if !snapshot.vehiclesLoaded {
                    Text(model.hasKey ? "Live vehicle data could not be loaded yet, so only your notes are shown." : "Add your Transport for NSW key in Settings to see live vehicles. Your notes work without it.")
                        .font(.footnote).foregroundStyle(.muted)
                }
                if let problem { Text(problem).font(.footnote).foregroundStyle(.orange) }
                ForEach(snapshot.legs) { leg in
                    DisclosureGroup {
                        VehicleLegDetail(leg: leg, snapshot: snapshot, editor: $editor, reload: reload)
                    } label: { VehicleLegLabel(leg: leg, showHeadline: snapshot.vehiclesLoaded) }
                }
                if let problem = model.notesProblem { Text(problem).font(.footnote).foregroundStyle(.orange) }
            } header: {
                Text("Vehicles and notes")
            } footer: {
                Text("Nothing here is guessed: a fact the feed did not send is left out, and each one says where it came from. Notes are kept on this iPhone only.")
            }
            .sheet(item: $editor) { subject in
                NoteEditorSheet(subject: subject, serviceDate: snapshot.serviceDate) { await reload() }
            }
        }
    }
}

private struct VehicleLegLabel: View {
    let leg: VehicleLegData
    let showHeadline: Bool

    var body: some View {
        let background = RouteStyle.hex(mode: leg.mode, shortName: leg.routeShortName, routeId: leg.routeId)
        HStack(spacing: 8) {
            HStack(spacing: 4) {
                Image(systemName: RouteStyle.modeSymbol[leg.mode] ?? "questionmark.circle")
                Text(leg.routeShortName.isEmpty ? (RouteStyle.modeLabel[leg.mode] ?? "") : leg.routeShortName).fontWeight(.semibold)
            }
            .font(.caption)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(Color(hex: background), in: RoundedRectangle(cornerRadius: 6))
            .foregroundStyle(Color(hex: RouteStyle.textHex(on: background)))
            Text(showHeadline ? leg.view.headline : "\(RouteStyle.modeLabel[leg.mode] ?? "") \(leg.routeShortName)")
            if !leg.notes.isEmpty {
                Text("· \(leg.notes.count) note\(leg.notes.count == 1 ? "" : "s")").font(.footnote).foregroundStyle(.muted)
            }
        }
    }
}

/// Colours for the per-car occupancy squares, as on the web.
private let occupancyColours: [String: Color] = [
    "empty": Color(hex: "#15803d"), "many_seats": Color(hex: "#65a30d"), "few_seats": Color(hex: "#ca8a04"),
    "standing_room": Color(hex: "#ea580c"), "crushed": Color(hex: "#b91c1c"), "full": Color(hex: "#7f1d1d"), "not_accepting": Color(hex: "#4b5563"),
]

private struct VehicleLegDetail: View {
    @EnvironmentObject private var model: PlannerModel
    let leg: VehicleLegData
    let snapshot: VehicleSnapshot
    @Binding var editor: NoteEditorSubject?
    let reload: () async -> Void
    @State private var typed = ""

    private var view: VehicleViewData { leg.view }

    private func carDescription(_ car: VehicleCar) -> String {
        var parts: [String] = []
        if let name = car.typeName { parts.append("\(name) (\(car.typeSource ?? "feed"))") }
        if let text = car.occupancyText { parts.append(text) }
        parts += car.facilities.map { "\($0.text) (\($0.source))" }
        return parts.joined(separator: ", ")
    }

    var body: some View {
        if snapshot.vehiclesLoaded {
            if view.present, view.fleet.found, let name = view.fleet.className {
                Text("Matched to \(name) from the feed's model (\(view.fleet.matchedOn ?? name)).").font(.footnote).foregroundStyle(.muted)
            } else if view.present, let message = view.fleet.message {
                Text(message).font(.footnote).foregroundStyle(.muted)
            }
            if let set = view.setNumber { Text("Set \(set.value) (\(set.source))") }
            if let identity = view.identity { Text("\(identity.label) \(identity.value) (\(identity.source))") }
            if let detail = view.modelDetail { Text(detail).font(.footnote).foregroundStyle(.muted) }
            if let occupancy = view.occupancyText { Text("Occupancy: \(occupancy) (whole vehicle, from the feed)") }
            if let air = view.airConditioning { Text(air).font(.footnote).foregroundStyle(.muted) }
            if let chair = view.wheelchairText { Text("\(chair) (from the feed)").font(.footnote).foregroundStyle(.muted) }
            Text(view.position.text).font(.footnote).foregroundStyle(.muted)
            if !view.consist.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 3) {
                        ForEach(view.consist) { car in
                            Text(car.label.replacingOccurrences(of: "Car ", with: ""))
                                .font(.caption2.weight(.semibold))
                                .frame(minWidth: 26, minHeight: 26)
                                .background(car.occupancy.flatMap { occupancyColours[$0] } ?? Color.gray.opacity(0.25), in: RoundedRectangle(cornerRadius: 4))
                                .foregroundStyle(car.occupancy == nil ? Color.primary : Color.white)
                                .accessibilityLabel("\(car.label): \(carDescription(car).isEmpty ? "no data" : carDescription(car))")
                        }
                    }
                }
                ForEach(view.consist.filter { $0.occupancyText != nil || $0.typeName != nil || !$0.facilities.isEmpty }) { car in
                    Text("\(car.label): \(carDescription(car))").font(.footnote).foregroundStyle(.muted)
                }
                if let note = view.layoutNote { Text(note).font(.footnote).foregroundStyle(.muted) }
            }
            if leg.mode == "rail" {
                TextField("Set number (optional, typed by you), for example T 45", text: $typed)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .onAppear { typed = model.typedSets[leg.tripKey] ?? "" }
                    .onSubmit { model.typedSets[leg.tripKey] = typed.trimmingCharacters(in: .whitespaces); Task { await reload() } }
                    .submitLabel(.done)
            }
            if let hint = view.setNumberHint, view.setNumber == nil { Text(hint).font(.footnote).foregroundStyle(.muted) }
        }
        ForEach(leg.notes) { note in
            NoteRow(note: note)
                .swipeActions {
                    Button(role: .destructive) { Task { await model.removeNote(note); await reload() } } label: { Label("Delete", systemImage: "trash") }
                    Button { editor = NoteEditorSubject(leg: leg, editing: note) } label: { Label("Edit", systemImage: "pencil") }.tint(.blue)
                }
        }
        if leg.targets.isEmpty {
            Text("Nothing to attach a note to yet for this trip.").font(.footnote).foregroundStyle(.muted)
        } else {
            Button { editor = NoteEditorSubject(leg: leg, editing: nil) } label: { Label("Add a note", systemImage: "square.and.pencil") }
        }
    }
}

private struct NoteRow: View {
    let note: Note

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(note.text)
            HStack(spacing: 6) {
                Text(note.scope.capitalized)
                if let rating = note.rating { Text(String(repeating: "★", count: rating)) }
                if let seen = note.seenOn { Text(seen) }
                if let route = note.route { Text(route) }
            }
            .font(.caption).foregroundStyle(.muted)
            if !note.tags.isEmpty { Text(note.tags.map { "#\($0)" }.joined(separator: " ")).font(.caption).foregroundStyle(.muted) }
        }
    }
}

/// What the note sheet is for: a new note on one of the leg's targets, or an existing note being changed.
struct NoteEditorSubject: Identifiable {
    let id = UUID()
    let leg: VehicleLegData
    let editing: Note?
}

private struct NoteEditorSheet: View {
    @EnvironmentObject private var model: PlannerModel
    @Environment(\.dismiss) private var dismiss
    let subject: NoteEditorSubject
    let serviceDate: String
    let done: () async -> Void

    @State private var targetID: String
    @State private var text: String
    @State private var tags: String
    @State private var rating: Int
    @State private var error: String?

    init(subject: NoteEditorSubject, serviceDate: String, done: @escaping () async -> Void) {
        self.subject = subject
        self.serviceDate = serviceDate
        self.done = done
        _targetID = State(initialValue: subject.leg.targets.first?.id ?? "")
        _text = State(initialValue: subject.editing?.text ?? "")
        _tags = State(initialValue: subject.editing?.tags.joined(separator: ", ") ?? "")
        _rating = State(initialValue: subject.editing?.rating ?? 0)
    }

    var body: some View {
        NavigationStack {
            Form {
                if subject.editing == nil {
                    Picker("Note on", selection: $targetID) {
                        ForEach(subject.leg.targets) { target in Text("\(target.label) (\(target.scope))").tag(target.id) }
                    }
                } else if let note = subject.editing {
                    Text("\(note.scope.capitalized) note").foregroundStyle(.muted)
                }
                Section("Your note") {
                    TextEditor(text: $text).frame(minHeight: 90)
                }
                Section {
                    TextField("Tags, comma separated", text: $tags).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Picker("Rating", selection: $rating) {
                        Text("None").tag(0)
                        ForEach(1...5, id: \.self) { Text("\($0)").tag($0) }
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle(subject.editing == nil ? "New note" : "Edit note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } } }
            }
        }
    }

    private func save() async {
        let result: String?
        if let note = subject.editing {
            result = await model.editNote(note, text: text, tags: tags, rating: rating == 0 ? nil : rating)
        } else if let target = subject.leg.targets.first(where: { $0.id == targetID }) ?? subject.leg.targets.first {
            result = await model.addNote(target: target, text: text, tags: tags, rating: rating == 0 ? nil : rating, seenOn: serviceDate, route: subject.leg.routeShortName)
        } else {
            result = "Nothing to attach a note to yet for this trip."
        }
        if let result { error = result; return }
        await done()
        dismiss()
    }
}

/// Settings: move the notes between devices as one JSON file, the only way to do it (there is no sync). Import merges and never deletes.
struct NotesTransferSection: View {
    @EnvironmentObject private var model: PlannerModel
    @State private var exportURL: URL?
    @State private var importing = false
    @State private var result: String?

    var body: some View {
        Section {
            Text(model.notes.isEmpty ? "No notes yet." : "\(model.notes.count) note\(model.notes.count == 1 ? "" : "s") kept on this iPhone.")
            Button("Export notes") { Task { await export() } }.disabled(model.notes.isEmpty)
            Button("Import notes from a file") { importing = true }
            if let result { Text(result).font(.footnote).foregroundStyle(.muted) }
        } header: {
            Text("Vehicle notes")
        } footer: {
            Text("Notes are kept on this iPhone only. Export makes one file you can open on another device; importing merges a file in and never deletes a note.")
        }
        .sheet(item: Binding(get: { exportURL.map(ShareItem.init) }, set: { if $0 == nil { exportURL = nil } })) { item in
            ShareSheet(url: item.url)
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json, .plainText]) { picked in
            Task { await load(picked) }
        }
    }

    private func export() async {
        guard let json = await model.exportNotesJSON() else { result = "The notes could not be exported."; return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("vehicle-notes.json")
        do {
            try Data(json.utf8).write(to: url, options: .atomic)
            exportURL = url
        } catch { result = "The file could not be written: \(error.localizedDescription)" }
    }

    private func load(_ picked: Result<URL, Error>) async {
        switch picked {
        case .failure(let error): result = error.localizedDescription
        case .success(let url):
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url), let json = String(data: data, encoding: .utf8) else { result = "That file could not be read."; return }
            result = await model.importNotesJSON(json)
        }
    }
}

private struct ShareItem: Identifiable { let url: URL; var id: URL { url } }

private struct ShareSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [url], applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
