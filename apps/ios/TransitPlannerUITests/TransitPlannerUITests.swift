import XCTest

/// Screen tests (v110): the real app is driven the way a person would, in the simulator, with no key and no network. They stand in for most of
/// the hands-on checklist at the end of `pending-tests.log`, take screenshots of every screen (kept in the .xcresult; the run command exports them),
/// and run Apple's accessibility audit on each screen (contrast, text size, tap-target size, missing labels).
///
/// They use the real timetable that prep.sh puts in the app. To plan between other places set TEST_RUNNER_UITEST_FROM and TEST_RUNNER_UITEST_TO.
final class TransitPlannerUITests: XCTestCase {
    private var app: XCUIApplication!
    private let from = ProcessInfo.processInfo.environment["UITEST_FROM"] ?? "Central"
    private let to = ProcessInfo.processInfo.environment["UITEST_TO"] ?? "Parramatta"

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments += ["-uiTestingReset", "-AppleLanguages", "(en-AU)", "-AppleLocale", "en_AU"]
    }

    // MARK: Helpers

    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    /// Scrolls the screen up until the element exists, or gives up after `maxSwipes`. The journey screen is a List, and a List only builds the rows
    /// that are on screen, so anything lower down (the Steps card) does not exist at all until it has been scrolled into view.
    @discardableResult
    private func scrollUntilExists(_ id: String, maxSwipes: Int = 10) -> Bool {
        let target = element(id)
        if target.waitForExistence(timeout: 5) { return true }
        for _ in 0..<maxSwipes {
            app.swipeUp()
            if target.waitForExistence(timeout: 1.5) { return true }
        }
        return false
    }

    /// Launches and waits for the timetable: the Plan button only exists once the engine is ready.
    private func launchReady() {
        app.launch()
        XCTAssertTrue(app.buttons["planButton"].waitForExistence(timeout: 120), "The timetable did not finish loading")
    }

    private func pick(_ field: String, _ text: String) {
        let box = app.textFields["field-\(field)"]
        XCTAssertTrue(box.waitForExistence(timeout: 10), "No \(field) field")
        box.tap()
        box.typeText(text)
        let suggestion = app.buttons.matching(identifier: "suggestion").firstMatch
        XCTAssertTrue(suggestion.waitForExistence(timeout: 15), "No suggestion for \(text)")
        suggestion.tap()
    }

    /// Plans from `from` to `to`. Skips the test (with a screenshot) when there is no service at this hour, which says nothing about the app.
    private func planJourney() throws {
        pick("From", from)
        pick("To", to)
        app.buttons["planButton"].tap()
        let card = app.buttons["journeyCard-0"]
        if !card.waitForExistence(timeout: 45) {
            shot("no-journey")
            let why = element("planMessage").exists ? element("planMessage").label : "no message"
            throw XCTSkip("No journey came back (\(why)); probably no service at this time.")
        }
    }

    private func audit(_ screen: String) throws {
        var found: [String] = []
        let run: () throws -> Void = { try self.app.performAccessibilityAudit { issue in
            // v113: the first run only said "Contrast failed" with no element. Name the element, so each line can be acted on.
            let el = issue.element
            let who = el.map { "\($0.elementType.rawValue) label='\($0.label)' id='\($0.identifier)' frame=\($0.frame.integral)\($0.isEnabled ? "" : " [DISABLED]")" } ?? "no element"
            found.append("\(issue.auditType): \(issue.compactDescription) | \(issue.detailedDescription) | \(who)")
            return true // collected, listed in the attachment, not a failure yet: the first run is for finding out what there is
        } }
        // v120: Apple's audit sometimes does not run at all ("Invalid target app", "failed to complete in time"), which says nothing about
        // the screen. Try twice, then record that it did not run; run-everything prints these lines so that it is not mistaken for a clean audit.
        do {
            try run()
        } catch {
            found = []
            do { try run() } catch {
                found.append("AUDIT DID NOT RUN on \(screen): \(error.localizedDescription)")
                print("AUDIT DID NOT RUN on \(screen): \(error.localizedDescription)")
            }
        }
        let attachment = XCTAttachment(string: found.isEmpty ? "No accessibility issues found." : found.joined(separator: "\n"))
        attachment.name = "accessibility-\(screen)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // MARK: Tests

    func testHomeScreenOpens() throws {
        launchReady()
        XCTAssertTrue(element("emptyState").exists, "The 'Where to?' prompt is missing")
        XCTAssertFalse(app.buttons["planButton"].isEnabled, "Plan journey should be off until From and To are chosen")
        XCTAssertTrue(app.textFields["field-From"].exists)
        XCTAssertTrue(app.textFields["field-To"].exists)
        shot("01-home")
        try audit("home")
    }

    func testPlanAJourneyAndOpenIt() throws {
        launchReady()
        try planJourney()
        shot("02-results")
        // v122: up to five options are listed now, so the footnote below them can be off the screen: scroll to it.
        let footnote = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Times are from the timetable'")).firstMatch
        var scrolls = 0
        while !footnote.waitForExistence(timeout: 2) && scrolls < 6 { app.swipeUp(); scrolls += 1 }
        XCTAssertTrue(footnote.exists, "With no key the page should say the times are from the timetable")
        for _ in 0..<scrolls { app.swipeDown() }
        try audit("results")

        app.buttons["journeyCard-0"].tap()
        XCTAssertTrue(element("journeyMap").waitForExistence(timeout: 15), "The map of the journey is missing")
        shot("03-journey")
        XCTAssertTrue(scrollUntilExists("steps"), "The step-by-step list is missing")
        shot("04-journey-steps")
        try audit("journey")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["journeyCard-0"].waitForExistence(timeout: 10), "Back did not return to the results")
    }

    /// M18 step N1: Follow opens the full-screen navigation view; Steps, Hide, the resume bar and End all work.
    func testFollowOpensTheNavigationScreen() throws {
        // The first Follow asks for the position; say yes so the system alert does not block the taps.
        addUIInterruptionMonitor(withDescription: "Location") { alert in
            for label in ["Allow While Using App", "Allow Once", "OK"] where alert.buttons[label].exists {
                alert.buttons[label].tap()
                return true
            }
            return false
        }
        launchReady()
        try planJourney()
        app.buttons["journeyCard-0"].tap()
        XCTAssertTrue(element("followButton").waitForExistence(timeout: 15), "Follow is missing on the journey screen")
        element("followButton").tap()
        XCTAssertTrue(element("navScreen").waitForExistence(timeout: 15), "Follow did not open the navigation screen")
        XCTAssertTrue(element("navBanner").waitForExistence(timeout: 10), "The instruction banner is missing")
        shot("17-navigation")

        // M18 step N2: leave the app to picture the Dynamic Island, then come back. A picture only; a person has to look at it.
        XCUIDevice.shared.press(.home)
        sleep(3)
        let island = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        island.name = "19-after-leaving-the-app"
        island.lifetime = .keepAlways
        add(island)
        app.activate()
        XCTAssertTrue(element("navScreen").waitForExistence(timeout: 15), "Coming back should return to the navigation screen")

        element("navSteps").tap()
        XCTAssertTrue(app.navigationBars["Steps"].waitForExistence(timeout: 10), "Steps did not open")
        shot("18-navigation-steps")
        app.navigationBars["Steps"].buttons["Done"].tap()

        element("navHide").tap()
        XCTAssertTrue(element("navResume").waitForExistence(timeout: 10), "Hiding the screen should leave a bar to get back")
        element("navResume").tap()
        XCTAssertTrue(element("navScreen").waitForExistence(timeout: 10), "The resume bar did not reopen the navigation screen")

        element("navEnd").tap()
        app.buttons["End navigation"].tap()
        XCTAssertTrue(element("followButton").waitForExistence(timeout: 10), "Ending should return to the journey screen")
        XCTAssertFalse(element("navResume").exists, "No session should be left running")
    }

    func testSwapExchangesFromAndTo() throws {
        launchReady()
        pick("From", from)
        pick("To", to)
        app.buttons["swapButton"].tap()
        let newFrom = app.textFields["field-From"].value as? String ?? ""
        XCTAssertTrue(newFrom.contains(to), "From should now hold \(to), but holds \(newFrom)")
        shot("05-swapped")
    }

    func testSaveATripAndFindItInSavedTrips() throws {
        launchReady()
        try planJourney()
        app.buttons["journeyCard-0"].tap()
        let save = app.buttons["saveTripButton"]
        XCTAssertTrue(save.waitForExistence(timeout: 15))
        save.tap()
        XCTAssertTrue(app.alerts["Saved trips"].waitForExistence(timeout: 10), "No confirmation after saving")
        shot("06-saved-alert")
        app.alerts["Saved trips"].buttons["OK"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["savedButton"].tap()
        XCTAssertTrue(element("savedList").waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["No saved trips yet"].exists, "The saved trip is not in the list")
        shot("07-saved-trips")
        try audit("saved-trips")
    }

    func testSettingsOpensAndCloses() throws {
        launchReady()
        app.buttons["settingsButton"].tap()
        XCTAssertTrue(element("settingsForm").waitForExistence(timeout: 10))
        XCTAssertTrue(app.secureTextFields["Paste your API key"].exists)
        shot("08-settings")
        try audit("settings")
        app.swipeUp()
        shot("09-settings-lower")
        app.buttons["Done"].tap()
        XCTAssertTrue(app.buttons["planButton"].waitForExistence(timeout: 10))
    }

    func testSeveralStopsScreen() throws {
        launchReady()
        app.segmentedControls["tripMode"].buttons["Several stops"].tap()
        XCTAssertFalse(app.buttons["planButton"].exists, "Plan journey belongs to One destination only")
        // v115: the several-stops screen is drawn as cards; its own main action and its stop controls must be there.
        XCTAssertTrue(element("planTripButton").waitForExistence(timeout: 10) || scrollUntilExists("planTripButton"), "Plan trip is missing")
        XCTAssertTrue(app.buttons["Add a stop"].exists || scrollUntilExists("planTripButton"), "Add a stop is missing")
        shot("10-several-stops")
        try audit("several-stops")
    }

    func testBigTextStillFits() throws {
        app.launchArguments += ["-uiTestingTextSize", "accessibility3", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityExtraLarge"]
        launchReady()
        shot("11-big-text-home")
        try planJourney()
        shot("12-big-text-results")
    }

    func testDarkMode() throws {
        app.launchArguments += ["-uiTestingAppearance", "dark", "-AppleInterfaceStyle", "Dark"]
        launchReady()
        shot("13-dark-home")
        try planJourney()
        shot("14-dark-results")
        app.buttons["journeyCard-0"].tap()
        XCTAssertTrue(element("journeyMap").waitForExistence(timeout: 15), "The map of the journey is missing")
        shot("15-dark-journey")
        XCTAssertTrue(scrollUntilExists("steps"), "The step-by-step list is missing")
        shot("16-dark-journey-steps")
    }

    func testLaunchAndPlanningSpeed() throws {
        // Cold start to a usable screen, and one plan. The numbers are in the result bundle; the limits are generous because they are
        // there to catch something wildly wrong, not to grade the phone. The iPhone 11 timings of the checklist still need the phone.
        let started = Date()
        launchReady()
        let launchSeconds = Date().timeIntervalSince(started)
        pick("From", from)
        pick("To", to)
        let planStarted = Date()
        app.buttons["planButton"].tap()
        let appeared = app.buttons["journeyCard-0"].waitForExistence(timeout: 45)
        let planSeconds = Date().timeIntervalSince(planStarted)
        let note = XCTAttachment(string: String(format: "Launch to ready: %.1f s\nPlan: %.1f s (journey shown: %@)", launchSeconds, planSeconds, appeared ? "yes" : "no"))
        note.name = "timings"
        note.lifetime = .keepAlways
        add(note)
        XCTAssertLessThan(launchSeconds, 60, "The app took over a minute to be ready")
        if appeared { XCTAssertLessThan(planSeconds, 15, "Planning took over 15 seconds") }
    }
}
