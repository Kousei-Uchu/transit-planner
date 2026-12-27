import ActivityKit
import SwiftUI
import WidgetKit

/// The widget extension: it only draws the Live Activity of the navigation session (M18 step N2). The app supplies every word.
@main
struct TransitPlannerLiveBundle: WidgetBundle {
    var body: some Widget { TripLiveWidget() }
}

struct TripLiveWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TripActivityAttributes.self) { context in
            LockScreenTrip(attributes: context.attributes, state: context.state, stale: context.isStale)
                .padding(14)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: context.state.symbol).font(.title2).foregroundStyle(toneColor(context.state.tone))
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if let left = context.state.minutesLeft { Text("\(left) min").font(.headline.monospacedDigit()) }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(context.state.headline).font(.subheadline.weight(.semibold)).lineLimit(2)
                        ProgressView(value: context.state.progress).tint(toneColor(context.state.tone))
                        if let eta = context.state.eta {
                            Text("Arrive \(eta), \(context.attributes.destination)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
            } compactLeading: {
                Image(systemName: context.state.symbol).foregroundStyle(toneColor(context.state.tone))
            } compactTrailing: {
                if let left = context.state.minutesLeft { Text("\(left)m").monospacedDigit() }
            } minimal: {
                Image(systemName: context.state.symbol).foregroundStyle(toneColor(context.state.tone))
            }
            .keylineTint(toneColor(context.state.tone))
        }
    }
}

/// The app's brand teal (AccentColor, dark variant) for normal; the extension has no asset catalogue of its own.
private func toneColor(_ tone: String) -> Color {
    switch tone {
    case "warn": return .orange
    case "done": return .green
    default: return Color(red: 0.08, green: 0.72, blue: 0.65)
    }
}

/// The lock screen and the notification banner.
private struct LockScreenTrip: View {
    let attributes: TripActivityAttributes
    let state: TripActivityAttributes.ContentState
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: state.symbol).font(.title2).foregroundStyle(toneColor(state.tone)).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(state.headline).font(.headline).lineLimit(2)
                    if let detail = state.detail { Text(detail).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if let left = state.minutesLeft { Text("\(left) min").font(.title3.weight(.bold).monospacedDigit()) }
            }
            ProgressView(value: state.progress).tint(toneColor(state.tone))
            HStack {
                Text(([attributes.destination] + (attributes.routes.isEmpty ? [] : [attributes.routes.joined(separator: " \u{2192} ")])).joined(separator: " \u{00B7} "))
                    .lineLimit(1)
                Spacer(minLength: 8)
                if stale {
                    Text("Not updating")
                } else if let eta = state.eta {
                    Text("Arrive \(eta)").monospacedDigit()
                }
            }
            .font(.caption).foregroundStyle(.secondary)
        }
    }
}
