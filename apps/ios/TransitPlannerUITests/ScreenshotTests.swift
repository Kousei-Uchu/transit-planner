import XCTest

/// Walks the redesigned app and saves a picture of each screen (v211), for review off the Mac. Run by
/// scripts/ios-report.sh; skipped otherwise. A screen that cannot be reached is noted and the walk goes on.
final class ScreenshotTests: XCTestCase {
    private var app: XCUIApplication!
    private var folder = ""
    private var number = 0
    private var notes: [String] = []

    func testCaptureTheApp() throws {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS_DIR"] else { throw XCTSkip("Only run by scripts/ios-report.sh") }
        folder = dir
        continueAfterFailure = true
        app = XCUIApplication()
        app.launchArguments = ["-uiTestingReset", "-showHome", "-AppleLanguages", "(en-AU)", "-AppleLocale", "en_AU"]
        defer { try? notes.joined(separator: "\n").write(toFile: "\(folder)/notes.txt", atomically: true, encoding: .utf8) }
        guard start() else { return }
        shot("home")
        search(picture: true)

        let card = app.buttons["journeyCard-0"]
        shot("preview-transit")
        if card.exists {
            card.tap()
            pause(4)
            shot("journey")
            if tap(app.buttons["mapSizeButton"], "the panel handle") { pause(1); shot("journey-big-map"); app.buttons["mapSizeButton"].tap() }
            if tap(app.buttons["followButton"], "Start") {
                allowLocation(); pause(6); shot("live-journey")
                tap(app.buttons["navHide"], "Hide")
                pause(1); shot("journey-resume-bar")
            }
        }

        // Each part starts the app afresh, so a screen that will not close cannot lose the rest.
        if start(), search(), tap(card, "the first journey") {
            let walk = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Walk directions'")).firstMatch
            // Short drags, either way: a full swipe can leave the first walk button above the panel (v219).
            for _ in 0..<12 where !(walk.exists && walk.isHittable) {
                let down = walk.exists && walk.frame.midY < app.frame.height * 0.6
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
                    .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.85 : 0.55)))
                pause(1)
            }
            if tap(walk, "walk directions") {
                allowLocation(); pause(8); shot("walk-guidance")
                if tap(app.buttons["Walk options"], "Walk options") { pause(1); shot("walk-options"); tap(app.buttons["Done"], "Done") }
                pause(2)
                if tap(app.buttons["End"], "End"), !app.buttons["Walk options"].waitForNonExistenceCompat(timeout: 10) {
                    note("End did not close the walking screen."); shot("walk-after-end")
                }
            }
        }

        if start(), search(), tap(app.buttons["Drive"], "the Drive tab") {
            _ = app.buttons["goButton"].waitForExistence(timeout: 90)
            shot("preview-drive")
            if tap(app.buttons["Options, tolls and car parks"], "drive options") { pause(3); shot("drive-options"); back() }
            if tap(app.buttons["goButton"], "Go") {
                let passenger = app.buttons["I am a passenger"]
                if passenger.waitForExistence(timeout: 5) { passenger.tap() }
                allowLocation(); pause(10); shot("drive-guidance")
                if tap(app.buttons["End"], "End"), !app.buttons["goButton"].waitForExistence(timeout: 10) {
                    note("End did not close the driving screen."); shot("drive-after-end")
                }
            }
        }

        // With a destination chosen, so the pictures show what Cycle and Boat start filled with (v221).
        if start(), search() {
            for (item, name) in [("Cycling", "cycling"), ("Boating", "boating"), ("All trip options", "all-options")] {
                if tap(app.buttons["Menu"], "Menu"), tap(app.buttons[item], item) { pause(3); shot(name); back() }
            }
            if tap(app.buttons["Menu"], "Menu") { pause(1); shot("menu") }
        }
    }

    /// Launches the app afresh and waits for the timetable.
    private func start() -> Bool {
        app.terminate()
        app.launch()
        allowLocation()
        guard app.buttons["whereTo"].waitForExistence(timeout: 60) else { shot("home-missing"); note("The home screen did not appear."); return false }
        // The search bar shows while the timetable is still loading.
        _ = app.staticTexts["Loading the timetable"].waitForNonExistenceCompat(timeout: 150)
        return true
    }

    /// Chooses Parramatta as the destination and waits for the journeys.
    @discardableResult
    private func search(picture: Bool = false) -> Bool {
        if app.buttons["Clear destination"].exists { app.buttons["Clear destination"].tap() }
        guard tap(app.buttons["whereTo"], "Where to") else { return false }
        let field = app.textFields.firstMatch
        if field.waitForExistence(timeout: 10) { field.tap(); field.typeText("Parramatta") }
        // The simulator's first-use keyboard tip covers half the screen.
        if app.buttons["Continue"].waitForExistence(timeout: 2) { app.buttons["Continue"].tap() }
        let hit = app.buttons.matching(identifier: "searchHit").firstMatch
        _ = hit.waitForExistence(timeout: 20)
        if picture { shot("search") }
        guard tap(hit, "the first search result") else { return false }
        let card = app.buttons["journeyCard-0"]
        if !card.waitForExistence(timeout: 30), app.buttons["Show routes"].exists { app.buttons["Show routes"].tap() }
        _ = card.waitForExistence(timeout: 60)
        return true
    }

    @discardableResult
    private func tap(_ element: XCUIElement, _ what: String) -> Bool {
        guard element.waitForExistence(timeout: 10), element.isHittable else { note("Could not tap \(what)."); shot("stuck"); return false }
        element.tap()
        return true
    }

    private func back() {
        let button = app.navigationBars.buttons.element(boundBy: 0)
        if button.waitForExistence(timeout: 5) { button.tap() } else { note("No back button.") }
    }

    private func allowLocation() {
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow While Using App"]
        if allow.waitForExistence(timeout: 3) { allow.tap() }
    }

    private func pause(_ seconds: TimeInterval) { Thread.sleep(forTimeInterval: seconds) }
    private func note(_ text: String) { notes.append("after picture \(number): \(text)") }

    private func shot(_ name: String) {
        number += 1
        let file = String(format: "%@/%02d-%@.png", folder, number, name)
        do { try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: file)) }
        catch { note("Could not save \(name): \(error.localizedDescription)") }
    }
}

private extension XCUIElement {
    func waitForNonExistenceCompat(timeout: TimeInterval) -> Bool {
        XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: self)], timeout: timeout) == .completed
    }
}
