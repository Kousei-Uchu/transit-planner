import SwiftUI

/// Who is travelling (v117): a count for each fare type, or a sentence such as "two adults, one senior and one youth".
/// The fare shown for each journey becomes the total for everyone.
struct PartySheet: View {
    @EnvironmentObject private var model: PlannerModel
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var message: String?
    @State private var reading = false

    var body: some View {
        NavigationStack {
            List {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(PassengerType.allCases) { type in
                        Stepper(value: binding(for: type), in: 0...20) {
                            HStack {
                                Text(type.label)
                                Spacer(minLength: 8)
                                Text("\(model.party[type.rawValue] ?? 0)").font(.system(.body, design: .rounded).weight(.semibold)).monospacedDigit()
                            }
                        }
                        .accessibilityIdentifier("party-\(type.rawValue)")
                    }
                }
                .card()
                .cardRow()

                SectionLabel(text: "Or say it").cardRow(vertical: 2)
                VStack(alignment: .leading, spacing: 10) {
                    TextField("two adults, one senior and one youth", text: $text, axis: .vertical)
                        .textInputAutocapitalization(.never)
                        .submitLabel(.done)
                        .accessibilityIdentifier("partyText")
                    Button {
                        Task { await read() }
                    } label: { Text(reading ? "Reading" : "Use this") }
                        .buttonStyle(PillButtonStyle(minHeight: 44))
                        .disabled(reading || text.trimmingCharacters(in: .whitespaces).isEmpty)
                    if let message { Text(message).font(.footnote).foregroundStyle(.muted) }
                }
                .card()
                .cardRow()

                Text("Each journey shows the total for everyone. Every person is priced from their own fare type, using the timetable's scheduled times. Daily and weekly caps are not applied per person. Babies and toddlers are not priced.")
                    .font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Theme.page)
            .navigationTitle("Who is travelling")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { finish() } } }
        }
    }

    /// A count for one type. Setting the last person to zero is refused, so there is always someone to price.
    private func binding(for type: PassengerType) -> Binding<Int> {
        Binding(
            get: { model.party[type.rawValue] ?? 0 },
            set: { value in
                var next = model.party
                next[type.rawValue] = value
                if next.values.reduce(0, +) == 0 { return }
                model.party = next
            })
    }

    private func read() async {
        reading = true
        message = await model.readParty(text)
        if message == nil { text = "" }
        reading = false
    }

    /// Plans again when the party changed and there is a journey on screen, so the totals are not stale.
    private func finish() {
        dismiss()
        if model.from != nil, model.to != nil, !model.journeys.isEmpty { Task { await model.plan() } }
    }
}
