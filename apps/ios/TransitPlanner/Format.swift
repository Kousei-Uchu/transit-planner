import Foundation

/// The planner works on Sydney time, whatever time zone the phone is in.
let sydney = TimeZone(identifier: "Australia/Sydney")!

enum Format {
    /// "$4.65" from cents.
    static func cents(_ cents: Double) -> String { String(format: "$%.2f", cents / 100) }

    /// "09:05", or "00:20 (+1)" for a time past midnight of the query date.
    static func clock(_ sec: Double) -> String {
        let s = Int(sec.rounded())
        let day = s >= 86_400 ? s / 86_400 : 0
        let t = s - day * 86_400
        let text = String(format: "%02d:%02d", t / 3600, (t % 3600) / 60)
        return day > 0 ? "\(text) (+\(day))" : text
    }

    /// "1 h 5 min" or "12 min".
    static func duration(_ sec: Double) -> String {
        let m = Int((sec / 60).rounded())
        return m >= 60 ? "\(m / 60) h \(m % 60) min" : "\(m) min"
    }

    /// The engine's date ("YYYY-MM-DD") and seconds since midnight, both in Sydney time.
    static func engineTime(_ date: Date) -> (date: String, sec: Double) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = sydney
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        let day = String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
        return (day, Double((c.hour ?? 0) * 3600 + (c.minute ?? 0) * 60))
    }
}
