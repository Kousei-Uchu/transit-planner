import SwiftUI

/// The "Several stops" part of the planner. Shown inside `PlannerView`'s List, below the shared start place and leave time.
/// v115: drawn as cards like the rest of the planner (it was grouped-form sections). Mirrors the web panel (docs/multi-stop.md section 7).
struct MultiStopSections: View {
    @EnvironmentObject private var planner: PlannerModel
    @ObservedObject var model: MultiStopModel

    var body: some View {
        SectionLabel(text: "Stops, in order").cardRow(vertical: 2)
        ForEach($model.stops) { $stop in
            StopEditor(stop: $stop, number: number(of: stop), count: model.stops.count, model: model)
                .card()
                .cardRow()
        }
        Button { model.addStop() } label: { Label("Add a stop", systemImage: "plus") }
            .buttonStyle(PillButtonStyle(minHeight: 44))
            .disabled(model.stops.count >= MultiStopLimits.maxFormStops)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardRow(vertical: 2)
        Text("The start and leave time are the fields above. Add each place you need to go to.")
            .font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)

        optionsCard.cardRow()
        Text(model.bestOrder
             ? "Stops may be reordered to finish sooner, and the time saved is shown. Every order is checked for up to \(MultiStopLimits.exactUpToDefault) stops; with more, a good order is searched for but not proven best. A search can take a few seconds."
             : "Stops are visited in the order above and never move.")
            .font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)

        ForEach(model.errors, id: \.self) { StatusPill(text: $0, symbol: "exclamationmark.triangle.fill", color: .red).cardRow(vertical: 2) }

        if let shown = model.shown {
            if let problem = shown.problem {
                StatusPill(text: problem, symbol: "exclamationmark.triangle.fill", color: .red).cardRow(vertical: 2)
            }
            if let view = shown.view {
                VStack(alignment: .leading, spacing: 6) {
                    Text(view.finish).font(.timeStyle(.title3))
                    Text(view.orderNote).font(.subheadline).foregroundStyle(.muted)
                    if !view.saving.isEmpty { StatusPill(text: view.saving, symbol: "checkmark.circle.fill", color: .green) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .card()
                .cardRow()
                .accessibilityElement(children: .combine)

                SectionLabel(text: "Stops").cardRow(vertical: 2)
                ForEach(view.rows) { row in
                    NavigationLink { JourneyView(journey: row.journey) } label: { PlanRowView(row: row) }
                        .listRowBackground(CardBackground().padding(.vertical, 4))
                        .listRowSeparator(.hidden)
                        .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 12))
                }
                Text("Scheduled times only: live delays are not applied to multi-stop trips yet. Tap a stop to see how you get there.")
                    .font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)
            }
            Text("Planned in \(Int(shown.ms)) ms in the engine with \(shown.searches) journey search\(shown.searches == 1 ? "" : "es") (\(shown.method) order).")
                .font(.footnote).foregroundStyle(.muted).cardRow(vertical: 2)
        }
    }

    /// How the trip ends, whether to reorder, and the main action.
    private var optionsCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Picker("When the last stop is done", selection: $model.end) {
                Text("Finish there").tag(TripEnd.last)
                Text("Go back to where I started").tag(TripEnd.origin)
            }
            .pickerStyle(.menu)
            Divider()
            Toggle("Find the best order", isOn: $model.bestOrder).tint(Theme.brand)
            Button {
                Task { await model.plan(origin: planner.from, when: planner.when) }
            } label: {
                if model.busy { HStack(spacing: 8) { ProgressView().tint(.white); Text("Planning…") } }
                else { HStack(spacing: 8) { Image(systemName: "point.topleft.down.to.point.bottomright.curvepath.fill"); Text("Plan trip") } }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(model.busy)
            .accessibilityIdentifier("planTripButton")
        }
        .card()
    }

    private func number(of stop: StopDraft) -> Int {
        (model.stops.firstIndex { $0.id == stop.id } ?? 0) + 1
    }
}

/// One stop: place, stay, optional "arrive by" and "not before" times, and Up, Down and Remove.
struct StopEditor: View {
    @Binding var stop: StopDraft
    let number: Int
    let count: Int
    @ObservedObject var model: MultiStopModel

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Text("\(number)")
                    .font(.system(.footnote, design: .rounded).weight(.bold))
                    .foregroundStyle(.white)
                    .frame(width: 26, height: 26)
                    .background(Theme.brand, in: Circle())
                    .accessibilityHidden(true)
                PlaceField(title: "Stop \(number)", selection: $stop.place)
            }
            Divider()
            HStack {
                Text("Stay (min)")
                TextField("0", text: $stop.stayMin)
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.trailing)
            }
            OptionalTimeField(title: "Arrive by", text: $stop.arriveBy)
            OptionalTimeField(title: "Not before", text: $stop.openFrom)
            Divider()
            HStack(spacing: 10) {
                Button { model.moveStop(id: stop.id, by: -1) } label: { Label("Up", systemImage: "arrow.up") }.disabled(number == 1)
                Button { model.moveStop(id: stop.id, by: 1) } label: { Label("Down", systemImage: "arrow.down") }.disabled(number == count)
                Spacer(minLength: 0)
                Button(role: .destructive) { model.removeStop(id: stop.id) } label: { Label("Remove", systemImage: "trash") }
                    .buttonStyle(PillButtonStyle(tint: .red, minHeight: 44))
                    .disabled(count == 1)
            }
            // A custom button style, so a tap anywhere in the row does not fire every button in it.
            .buttonStyle(PillButtonStyle(minHeight: 44))
        }
    }
}

/// An optional clock time held as "HH:MM", or "" for not set: a switch, and a time picker when it is on.
struct OptionalTimeField: View {
    let title: String
    @Binding var text: String

    var body: some View {
        Toggle(title, isOn: Binding(
            get: { !text.isEmpty },
            set: { on in text = on ? (text.isEmpty ? "09:00" : text) : "" }))
        if !text.isEmpty {
            DatePicker("\(title) time", selection: dateBinding, displayedComponents: .hourAndMinute)
        }
    }

    /// The picker shows and edits hours and minutes only, in the phone's own calendar, so the same calendar turns it
    /// back into text. No time zone conversion is involved.
    private var dateBinding: Binding<Date> {
        Binding(
            get: {
                let parts = text.split(separator: ":").compactMap { Int($0) }
                var c = DateComponents()
                c.hour = parts.first ?? 9
                c.minute = parts.count > 1 ? parts[1] : 0
                return Calendar.current.date(from: c) ?? Date()
            },
            set: { date in
                let c = Calendar.current.dateComponents([.hour, .minute], from: date)
                text = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
            })
    }
}

struct PlanRowView: View {
    let row: PlanRow

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.title).font(.headline)
            Text(row.hop).font(.subheadline)
            Text(row.arrive).font(.subheadline).foregroundStyle(.muted)
            if !row.wait.isEmpty { Text(row.wait).font(.subheadline).foregroundStyle(.orange) }
            if !row.stay.isEmpty { Text(row.stay).font(.subheadline).foregroundStyle(.muted) }
            if !row.deadline.isEmpty { Text(row.deadline).font(.subheadline).foregroundStyle(.green) }
        }
    }
}
