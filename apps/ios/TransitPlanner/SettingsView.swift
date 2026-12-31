import SwiftUI

/// Where the person pastes their own Transport for NSW API key (a free account at opendata.transport.nsw.gov.au).
struct SettingsView: View {
    @EnvironmentObject private var model: PlannerModel
    @Environment(\.dismiss) private var dismiss
    @State private var key = ""
    @State private var saved = false
    @State private var fuelKey = ""
    @State private var fuelSecret = ""
    @State private var hasFuelKey = FuelKeyStore.load() != nil
    @State private var confirmForget = false
    @AppStorage("placeSearch") private var placeSearch = true
    @AppStorage("contactsSearch") private var contactsSearch = false
    @State private var contactsDenied = false

    /// Where addresses, places and contacts are looked up (v117). Stops and stations are always found on this iPhone.
    @ViewBuilder private var placesSection: some View {
        Section {
            Toggle("Find addresses and places", isOn: $placeSearch)
            Toggle("Find people from Contacts", isOn: Binding(
                get: { contactsSearch },
                set: { on in
                    guard on else { contactsSearch = false; return }
                    Task {
                        let granted = PlaceLookup.isAuthorized ? true : await PlaceLookup.requestContacts()
                        contactsSearch = granted
                        contactsDenied = !granted
                    }
                }))
            if contactsDenied { Text("Contacts access was not given. It can be turned on in the iPhone's Settings, Privacy, Contacts.").font(.footnote).foregroundStyle(.orange) }
        } header: {
            Label("Places", systemImage: "mappin.and.ellipse")
        } footer: {
            Text("Stops and stations are searched on this iPhone. With the first switch on, what you type is also sent to Apple Maps to find addresses, businesses and landmarks. With the second on, names are matched against your Contacts on this iPhone, and only the street address of a contact you type is sent to Apple Maps to find it on the map.")
        }
    }

    /// The learned walking pace (M7). The log stays on this iPhone.
    @ViewBuilder private var paceSection: some View {
        Section {
            Toggle("Learn my walking pace", isOn: $model.learnWalks)
            Text(model.pace?.text ?? "No walks learned yet, so walking times are the standard estimate.")
                .font(.footnote).foregroundStyle(.muted)
            if let note = model.paceNote { Text(note).font(.footnote).foregroundStyle(.orange) }
            if (model.pace?.n ?? 0) > 0 {
                Button("Forget my pace", role: .destructive) { confirmForget = true }
            }
        } header: {
            Label("Walking pace", systemImage: "figure.walk")
        } footer: {
            Text("When this is on, walks you really do while following a journey are timed to learn how fast you walk. Pretend positions never count. The log stays on this iPhone, and the learned pace is used the next time you plan.")
        }
        .confirmationDialog("Forget everything learned about your walking pace?", isPresented: $confirmForget, titleVisibility: .visible) {
            Button("Forget my pace", role: .destructive) { Task { await model.forgetPace() } }
        }
    }

    /// The api.nsw key and secret for pump prices (v195).
    @ViewBuilder private var fuelSectionKeys: some View {
        Section {
            SecureField("API key", text: $fuelKey)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            SecureField("API secret", text: $fuelSecret)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Save FuelCheck key") {
                guard FuelKeyStore.save(key: fuelKey, secret: fuelSecret) else { return }
                fuelKey = ""
                fuelSecret = ""
                hasFuelKey = true
            }
            .disabled(fuelKey.isEmpty || fuelSecret.isEmpty)
            if hasFuelKey {
                Label("A FuelCheck key is saved on this iPhone.", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                Button("Remove FuelCheck key", role: .destructive) { FuelKeyStore.remove(); hasFuelKey = false }
            }
            Link("api.nsw.gov.au", destination: URL(string: "https://api.nsw.gov.au")!)
        } header: {
            Label("Fuel prices", systemImage: "fuelpump")
        } footer: {
            Text("Make a free account at api.nsw, add an app with the Fuel API, and paste its key and secret.")
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("Paste your API key", text: $key)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Save key") {
                        saved = KeyStore.save(key)
                        if saved { key = ""; model.keyChanged() }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if model.hasKey {
                        Label("A key is saved on this iPhone.", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                        Button("Remove key", role: .destructive) { KeyStore.remove(); model.keyChanged() }
                    }
                } header: {
                    Label("Live times", systemImage: "dot.radiowaves.left.and.right")
                } footer: {
                    Text("With a key, journeys show delays, cancellations and missed connections. The key is stored in this iPhone's Keychain and is sent only to Transport for NSW. Without one the app shows timetable times.")
                }
                fuelSectionKeys
                placesSection
                paceSection
                Section {
                    NavigationLink("Vehicles and notes") { VehicleBrowserView() }
                    NavigationLink("Timetable data") { DataBrowserView() }
                }
                NotesTransferSection()
                Section("Getting a key") {
                    Text("Make a free account at the Transport for NSW Open Data portal, add an application, and copy its API key.")
                    Link("opendata.transport.nsw.gov.au", destination: URL(string: "https://opendata.transport.nsw.gov.au")!)
                }
                if saved == false && !key.isEmpty { Text("Not saved yet.").font(.footnote).foregroundStyle(.muted) }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.page)
            .accessibilityIdentifier("settingsForm")
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}
