import XCTest
@testable import TransitPlanner

/// Walking directions keep going with the screen off only if the app was built with the audio and location background modes.
/// The modes are declared in the `info:` block of project.yml (v113), because the `INFOPLIST_KEY_UIBackgroundModes` build setting cannot hold a
/// list and left the array empty in v107 to v112. If these fail, check that block, or add the two modes by hand in Xcode
/// (target, Signing & Capabilities, Background Modes).
final class BackgroundModesTests: XCTestCase {
    private func modes() -> [String] {
        let app = Bundle(identifier: "local.transitplanner.app") ?? Bundle.main
        return app.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
    }

    func testAudioBackgroundModeIsSet() {
        XCTAssertTrue(modes().contains("audio"), "UIBackgroundModes is \(modes())")
    }

    func testLocationBackgroundModeIsSet() {
        XCTAssertTrue(modes().contains("location"), "UIBackgroundModes is \(modes())")
    }
}
