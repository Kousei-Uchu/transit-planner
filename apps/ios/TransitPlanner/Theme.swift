import SwiftUI
import UIKit

/// The few shared style pieces of the visual pass (docs/ios-native-swiftui.md section 5.5, slice 5). Everything uses system
/// colours and Dynamic Type, so dark mode and larger text work without extra code.
enum Theme {
    static let corner: CGFloat = 8
    static let barHeight: CGFloat = 8
    static let barGap: CGFloat = 2

    // The visual design (v110). One brand colour (the app's AccentColor, a deep teal that also tints every button and link), large rounded
    // cards on the grouped system background, and rounded numerals for times. Everything adapts to dark mode and Dynamic Type.
    static let cardCorner: CGFloat = 20
    static let fieldCorner: CGFloat = 14
    static let gutter: CGFloat = 16
    static let brand = Color.accentColor
    static let brandDeep = Color(red: 0.04, green: 0.37, blue: 0.33)
    /// The page behind the cards.
    static let page = Color(.systemGroupedBackground)
    /// A card's fill.
    static let card = Color(.secondarySystemGroupedBackground)
    /// A field sitting inside a card.
    static let field = Color(.tertiarySystemGroupedBackground)
    /// v114: small secondary text. The system `.secondary` measured "nearly passed" or "failed" in the accessibility audit on the grouped
    /// background (12 December run). This is darker in light mode and lighter in dark mode: about 6:1 on the page and 7:1 on a card (computed, not
    /// yet re-measured by the audit).
    static let muted = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.72, alpha: 1) : UIColor(white: 0.33, alpha: 1) })
}

extension ShapeStyle where Self == Color {
    /// `.foregroundStyle(.muted)`: the readable secondary text colour (see `Theme.muted`).
    static var muted: Color { Theme.muted }
}

extension Font {
    /// Times and durations: rounded, bold, with digits of equal width so a list of times lines up and does not jitter when it refreshes.
    static func timeStyle(_ style: Font.TextStyle = .title2) -> Font { .system(style, design: .rounded).weight(.bold).monospacedDigit() }
}

/// A white rounded card with a hairline edge and a soft shadow.
struct CardBackground: View {
    var corner: CGFloat = Theme.cardCorner

    var body: some View {
        RoundedRectangle(cornerRadius: corner, style: .continuous)
            .fill(Theme.card)
            .overlay(RoundedRectangle(cornerRadius: corner, style: .continuous).strokeBorder(Color.primary.opacity(0.06), lineWidth: 1))
            .shadow(color: .black.opacity(0.07), radius: 10, x: 0, y: 4)
    }
}

extension View {
    /// Puts the view on a card.
    func card(padding: CGFloat = Theme.gutter) -> some View {
        self.padding(padding).background(CardBackground())
    }

    /// For a row of a List that is drawn as its own card: no list background, no separator, a little air around it.
    func cardRow(vertical: CGFloat = 6) -> some View {
        self
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: vertical, leading: 0, bottom: vertical, trailing: 0))
    }
}

/// The main action: full width, brand colour, a soft gradient, a clear pressed state and a clear disabled state.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            // v114: the disabled button was white text on a 35 percent teal fill, which the audit called "Contrast failed". Disabled now keeps a
            // readable dark label on a neutral grey fill, and still looks clearly off.
            .foregroundStyle(isEnabled ? Color.white : Theme.muted)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(
                RoundedRectangle(cornerRadius: Theme.fieldCorner, style: .continuous)
                    .fill(isEnabled
                          ? AnyShapeStyle(LinearGradient(colors: [Theme.brand, Theme.brandDeep], startPoint: .topLeading, endPoint: .bottomTrailing))
                          : AnyShapeStyle(Color(.systemFill)))
            )
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .opacity(configuration.isPressed ? 0.9 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// A small pill button, for "Now" and similar. `tint` colours it (red for Remove); `minHeight` gives it a 44 point tap target. A disabled one is dimmed.
struct PillButtonStyle: ButtonStyle {
    var tint: Color = Theme.brand
    var minHeight: CGFloat = 0
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .frame(minHeight: minHeight)
            .background(tint.opacity(configuration.isPressed ? 0.28 : 0.14), in: Capsule())
            .foregroundStyle(tint)
            .opacity(isEnabled ? 1 : 0.45)
            .contentShape(Capsule())
    }
}

/// A small heading above a group of rows.
struct SectionLabel: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .textCase(.uppercase)
            .foregroundStyle(.muted)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A coloured status line with a symbol: live notes, warnings, problems.
struct StatusPill: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(color.opacity(0.12), in: Capsule())
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// A small rounded label, for "Fastest", "Cheapest" and similar.
struct BadgeView: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Color.accentColor.opacity(0.15), in: Capsule())
            .foregroundStyle(Color.accentColor)
            .accessibilityLabel(text)
    }
}

/// The proportional bar under a journey: walks faint, vehicles in their line colour, waits left empty.
struct JourneyBarView: View {
    let segments: [BarSegment]

    var body: some View {
        if segments.isEmpty {
            EmptyView()
        } else {
            GeometryReader { geo in
                let gaps = Theme.barGap * CGFloat(max(segments.count - 1, 0))
                let usable = max(geo.size.width - gaps, 0)
                HStack(spacing: Theme.barGap) {
                    ForEach(segments) { segment in
                        block(segment).frame(width: usable * CGFloat(segment.fraction))
                    }
                }
            }
            .frame(height: Theme.barHeight)
            // The legs are listed in words just below, so the bar is decoration for VoiceOver.
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder private func block(_ segment: BarSegment) -> some View {
        switch segment.kind {
        case .transit:
            Capsule().fill(Color(hex: segment.colorHex))
        case .walk:
            Capsule().fill(Color(hex: segment.colorHex).opacity(0.35))
        case .wait:
            Capsule().stroke(Color(hex: segment.colorHex).opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [2, 2]))
        }
    }
}

/// A coloured circle with a symbol, for the From and To fields.
struct FieldDot: View {
    let symbol: String
    let color: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.caption.weight(.bold))
            .foregroundStyle(.white)
            .frame(width: 24, height: 24)
            .background(color, in: Circle())
            .accessibilityHidden(true)
    }
}
