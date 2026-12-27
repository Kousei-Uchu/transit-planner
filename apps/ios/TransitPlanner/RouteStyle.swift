import SwiftUI

/// Line and mode colours, ported from packages/app-core/src/routeColors.ts and modes.ts so the iPhone matches the web app.
/// Chart colours are from the "Transport Network Colour Chart" the owner supplied (7 December 2026).
enum RouteStyle {
    static let modeLabel: [String: String] = [
        "rail": "Train", "metro": "Metro", "tram": "Light rail", "bus": "Bus", "ferry": "Ferry", "other": "Other",
    ]
    static let modeSymbol: [String: String] = [
        "rail": "tram.fill", "metro": "tram.fill", "tram": "lightrail.fill", "bus": "bus.fill", "ferry": "ferry.fill", "other": "questionmark.circle",
    ]
    static let modeColor: [String: String] = [
        "rail": "#c2410c", "metro": "#168388", "tram": "#b91c1c", "bus": "#1d4ed8", "ferry": "#15803d", "other": "#4b5563",
    ]
    static let walkColor = "#374151"

    private static let lines: [String: String] = [
        "M1": "#168388",
        "T1": "#F99D1C", "T2": "#0098CD", "T3": "#F37021", "T4": "#005AA3", "T5": "#C4258F", "T6": "#7C3E21", "T7": "#6F818E", "T8": "#00954C", "T9": "#D11F2F",
        "F1": "#00774B", "F2": "#144734", "F3": "#648C3C", "F4": "#BFD730", "F5": "#286142", "F6": "#00AB51", "F7": "#00B189", "F8": "#55622B", "F9": "#65B32E", "F10": "#5AB031", "STKN": "#5AB031",
        "L1": "#BE1622", "L2": "#DD1E25", "L3": "#781140", "L4": "#BB2043", "NLR": "#EE343F",
    ]
    /// Intercity lines by their GTFS short code.
    private static let intercity: [String: String] = [
        "BMT": "#F99D1C", "CCN": "#D11F2F", "HUN": "#833134", "SCO": "#005AA3", "SHL": "#00954C",
    ]
    private static let regionalTrains = "#F6891F"
    private static let regionalCoaches = "#732A82"

    /// The line colour (hex, "#RRGGBB") for a transit leg, or the mode colour when the chart has none.
    /// Unlike the web version this matches intercity lines on the short code only (the leg has no long name), so a
    /// line whose code is not listed falls back to the mode colour.
    static func hex(mode: String, shortName: String, routeId: String) -> String {
        let short = shortName.trimmingCharacters(in: .whitespaces).uppercased()
        let feed = routeId.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
        if mode == "metro" { return lines["M1"]! }
        if mode == "rail" || mode == "tram" || mode == "ferry", let direct = lines[short] {
            let isTrain = short.range(of: #"^T\d$"#, options: .regularExpression) != nil
            let isTram = short.range(of: #"^(L\d|NLR)$"#, options: .regularExpression) != nil
            let isFerry = short.range(of: #"^(F\d+|STKN)$"#, options: .regularExpression) != nil
            if (mode != "rail" || isTrain) && (mode != "tram" || isTram) && (mode != "ferry" || isFerry) { return direct }
        }
        if mode == "rail" {
            if let hit = intercity[short] { return hit }
            if feed == "nswtrains" { return regionalTrains }
        }
        if mode == "bus" && feed == "nswtrains" { return regionalCoaches }
        return modeColor[mode] ?? modeColor["other"]!
    }

    static func hex(for leg: TransitLeg) -> String { hex(mode: leg.mode, shortName: leg.routeShortName, routeId: leg.routeId) }

    /// "#ffffff" or "#111827", whichever reads better on the background (WCAG contrast, as the web app does).
    static func textHex(on background: String) -> String {
        func luminance(_ hex: String) -> Double {
            let channels = rgb(hex).map { v in v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
        }
        let l = luminance(background)
        let whiteContrast = 1.05 / (l + 0.05)
        let darkContrast = (l + 0.05) / (luminance("#111827") + 0.05)
        return whiteContrast >= darkContrast ? "#ffffff" : "#111827"
    }

    /// Red, green, blue in 0...1. Anything that is not "#RRGGBB" reads as mid grey.
    static func rgb(_ hex: String) -> [Double] {
        let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard digits.count == 6, let value = Int(digits, radix: 16) else { return [0.5, 0.5, 0.5] }
        return [Double((value >> 16) & 0xff) / 255, Double((value >> 8) & 0xff) / 255, Double(value & 0xff) / 255]
    }
}

extension Color {
    /// A colour from "#RRGGBB".
    init(hex: String) {
        let c = RouteStyle.rgb(hex)
        self.init(red: c[0], green: c[1], blue: c[2])
    }
}

/// A small coloured label for a service, such as "T4" on blue or "391" on the bus colour.
struct RouteChip: View {
    let leg: TransitLeg

    var body: some View {
        let background = RouteStyle.hex(for: leg)
        HStack(spacing: 4) {
            Image(systemName: RouteStyle.modeSymbol[leg.mode] ?? "questionmark.circle")
            Text(leg.routeShortName).fontWeight(.semibold)
        }
        .font(.caption)
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(Color(hex: background), in: RoundedRectangle(cornerRadius: 6))
        .foregroundStyle(Color(hex: RouteStyle.textHex(on: background)))
        .accessibilityLabel("\(RouteStyle.modeLabel[leg.mode] ?? "Service") \(leg.routeShortName)")
    }
}
