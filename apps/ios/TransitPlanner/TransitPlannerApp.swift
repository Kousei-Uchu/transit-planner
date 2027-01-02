import SwiftUI

@main
struct TransitPlannerApp: App {
    @StateObject private var model = PlannerModel()

    init() {
        // The screen tests (apps/ios/TransitPlannerUITests) start from a clean slate: no saved trips, notes or learned pace left by an
        // earlier run. Only with this launch argument; a normal launch never touches those files.
        if CommandLine.arguments.contains("-uiTestingReset") {
            for url in [SavedTripsStore.defaultURL(), NotesStore.defaultURL(), PaceStore.defaultURL()] { try? FileManager.default.removeItem(at: url) }
        }
    }

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                // The screen tests were written for the form, so they still start there until they are moved over.
                if CommandLine.arguments.contains("-uiTestingReset") && !CommandLine.arguments.contains("-showHome") { PlannerView() } else { HomeView() }
            }
                .modifier(UITestOverrides())
                .environmentObject(model)
                .task {
                    await TripLiveActivity.endLeftovers() // no session exists at launch, so any activity still showing is old
                    await model.start()
                }
        }
    }
}

/// Lets the screen tests ask for dark mode or big text on the app itself. The system launch arguments for these
/// (-AppleInterfaceStyle, -UIPreferredContentSizeCategoryName) did not change anything in the simulator, so the
/// test passed without ever showing the setting. Without these arguments the app behaves as normal.
private struct UITestOverrides: ViewModifier {
    private static func value(_ key: String) -> String? {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: key), i + 1 < args.count else { return nil }
        return args[i + 1]
    }
    private var scheme: ColorScheme? {
        switch Self.value("-uiTestingAppearance") { case "dark": return .dark; case "light": return .light; default: return nil }
    }
    private var textSize: DynamicTypeSize? {
        switch Self.value("-uiTestingTextSize") { case "accessibility3": return .accessibility3; case "xxxLarge": return .xxxLarge; default: return nil }
    }
    @ViewBuilder func body(content: Content) -> some View {
        if let size = textSize { content.preferredColorScheme(scheme).dynamicTypeSize(size) }
        else { content.preferredColorScheme(scheme) }
    }
}
