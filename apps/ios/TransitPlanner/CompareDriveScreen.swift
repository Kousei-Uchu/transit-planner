import SwiftUI

/// Sets this journey's Opal fare against driving it, one way (v199). The distance comes from the drive planner and can be
/// changed; tolls and parking are typed. Fuel use and price are the ones kept by the driving screen.
struct CompareDriveScreen: View {
    let fare: FareEstimate
    let from: Place
    let to: Place
    @EnvironmentObject private var model: PlannerModel
    @AppStorage("carLitresPer100km") private var fuelUse = ""
    @AppStorage("fuelCentsPerLitre") private var fuelPrice = ""
    @State private var km = ""
    @State private var tolls = ""
    @State private var parking = ""
    @State private var distanceNote = "Finding the driving distance..."
    @State private var result: CompareResult?

    var body: some View {
        List {
            Section("Your car") {
                field("Fuel use (L per 100 km)", $fuelUse)
                field("Fuel price (cents per litre)", $fuelPrice)
            }
            Section {
                field("Distance (km)", $km)
                field("Tolls ($, optional)", $tolls)
                field("Parking ($, optional)", $parking)
            } header: {
                Text("The drive")
            } footer: {
                Text(distanceNote)
            }
            Section("Result") {
                if let result {
                    Text(result.headline).font(.headline)
                    ForEach(result.assumptions, id: \.self) { Text($0).font(.footnote).foregroundStyle(.secondary) }
                    Text("One way. The Opal fare is an estimate.").font(.footnote).foregroundStyle(.secondary)
                    if fare.uncertain { Text("The fare could be \(fare.display); the expected price is used.").font(.footnote).foregroundStyle(.secondary) }
                } else {
                    Text("Enter the distance, fuel use and fuel price.").foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Compare with driving")
        .navigationBarTitleDisplayMode(.inline)
        .task { await findDistance() }
        .task(id: [fuelUse, fuelPrice, km, tolls, parking]) { await compare() }
    }

    private func field(_ title: String, _ text: Binding<String>) -> some View {
        LabeledContent(title) {
            TextField("", text: text).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
        }
    }

    private func number(_ text: String) -> Double? {
        guard let value = Double(text.replacingOccurrences(of: ",", with: ".")), value >= 0 else { return nil }
        return value
    }

    private func findDistance() async {
        guard km.isEmpty else { return }
        let request = DriveRequest(from: .init(lat: from.lat, lon: from.lon), to: .init(lat: to.lat, lon: to.lon))
        let drive = try? await model.planDrive(request)
        if let drive, drive.found, let metres = drive.metres {
            km = String(format: "%.1f", metres / 1000)
            distanceNote = (drive.tolledMetres ?? 0) > 0
                ? "Distance from the drive planner. This route uses toll roads, so enter the toll."
                : "Distance from the drive planner. Change it if you would go another way."
        } else {
            distanceNote = "No driving route was found. Type the distance from another map."
        }
    }

    private func compare() async {
        guard let use = number(fuelUse), let price = number(fuelPrice), let distance = number(km) else {
            result = nil
            return
        }
        let request = CompareRequest(opalCents: fare.totalCents, km: distance, litresPer100km: use, fuelCentsPerLitre: price,
                                     tollsCents: number(tolls).map { $0 * 100 }, parkingCents: number(parking).map { $0 * 100 })
        result = try? await model.compareDrive(request)
    }
}
