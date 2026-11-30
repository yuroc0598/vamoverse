import XCTest

final class Journeys: XCTestCase {
    private func env(_ name: String) -> String {
        guard let value = ProcessInfo.processInfo.environment[name], !value.isEmpty else {
            XCTFail("\(name) is not set (run through npm run test:ios-native)")
            return ""
        }
        return value
    }

    private var baseURL: String { ProcessInfo.processInfo.environment["VAMO_BASE_URL"] ?? "http://localhost:3101" }

    override func setUp() {
        continueAfterFailure = false
    }

    override func record(_ issue: XCTIssue) {
        var issue = issue
        let tree = MainActor.assumeIsolated { XCUIApplication().debugDescription }
        if let path = ProcessInfo.processInfo.environment["VAMO_UI_TREE_FILE"], !path.isEmpty {
            try? "\(issue.compactDescription)\n\n\(tree)".write(toFile: path, atomically: true, encoding: .utf8)
        }
        let attachment = XCTAttachment(string: tree)
        attachment.name = "App UI tree at failure"
        attachment.lifetime = .keepAlways
        issue.add(attachment)
        super.record(issue)
    }

    @MainActor
    private func launch(fresh: Bool = false, as email: String? = nil, open path: String? = nil, autoVerify: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        var arguments = ["-VamoBaseURL", baseURL]
        if !autoVerify { arguments += ["-VamoDevVerify", "NO"] }
        if fresh { arguments += ["-VamoResetSession", "YES"] }
        if let email { arguments += ["-VamoSignInAs", email] }
        if let path { arguments += ["-VamoOpenLink", path] }
        app.launchArguments = arguments
        app.launch()
        return app
    }

    @MainActor
    private func signIn(_ app: XCUIApplication, as email: String) {
        let field = app.textFields["signin.email"]
        XCTAssertTrue(field.waitForExistence(timeout: 15), "the sign-in form")
        field.tap()
        field.typeText(email)
        app.buttons["signin.continue"].tap()
    }

    @MainActor
    private func hosted(_ query: (XCUIApplication) -> XCUIElement, in app: XCUIApplication, timeout: TimeInterval) -> XCUIElement? {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            for candidate in [query(app), query(safari)] where candidate.exists { return candidate }
            usleep(250_000)
        }
        return nil
    }

    @MainActor
    private func waitFor(_ element: XCUIElement, named name: String, _ format: String, _ args: Any..., timeout: TimeInterval = 15,
                         file: StaticString = #filePath, line: UInt = #line) {
        let predicate = NSPredicate(format: format, argumentArray: args)
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if element.exists && predicate.evaluate(with: element) { return }
            usleep(250_000)
        }
        let actual = element.exists ? "label \"\(element.label)\", enabled \(element.isEnabled)" : "not on screen"
        XCTFail("\(name): expected \(predicate.predicateFormat) within \(Int(timeout))s; it shows \(actual)", file: file, line: line)
    }

    @MainActor
    private func rowAction(_ label: String, in row: XCUIElement, app: XCUIApplication) -> XCUIElement {
        let direct = row.buttons[label]
        if direct.exists { return direct }
        let more = row.buttons["row.more"]
        guard more.exists else { return direct }
        let matches = app.buttons.matching(identifier: label)
        let before = Set(matches.allElementsBoundByIndex.map { "\($0.frame)" })
        more.tap()
        let grew = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count > %d", before.count), object: matches)
        _ = XCTWaiter.wait(for: [grew], timeout: 5)
        return matches.allElementsBoundByIndex.first { !before.contains("\($0.frame)") } ?? matches.element(boundBy: max(0, matches.count - 1))
    }

    private func text(containing fragment: String, in app: XCUIApplication) -> XCUIElement {
        app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", fragment)).firstMatch
    }

    @MainActor
    func test01_PlayerSignsIn() {
        let app = launch(fresh: true)
        signIn(app, as: "maya@demo.vamoverse.app")
        XCTAssertTrue(app.navigationBars["Hi, Maya"].waitForExistence(timeout: 15), "the player home")
        for tab in ["Home", "Find", "Messages", "Profile"] { XCTAssertTrue(app.tabBars.buttons[tab].exists, "the \(tab) tab") }
        XCTAssertFalse(app.tabBars.buttons["Money"].exists, "players don't get provider tabs")

        app.terminate()
        let again = launch()
        XCTAssertTrue(again.navigationBars["Hi, Maya"].waitForExistence(timeout: 15), "still signed in after relaunch")
    }

    @MainActor
    func test02_PlayerBooksAndPays() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let book = app.buttons["book.submit"]
        XCTAssertTrue(book.waitForExistence(timeout: 20), "the book panel")
        XCTAssertEqual(book.label, "Book and pay")
        book.tap()

        guard let complete = hosted({ $0.buttons["Complete"] }, in: app, timeout: 90) else { return XCTFail("the checkout page") }
        complete.tap()
        let headline = app.descendants(matching: .any)["booking.headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 20), "the booking screen")
        waitFor(headline, named: "booking headline", "label BEGINSWITH %@", "You’re booked")
        let paid = app.staticTexts["booking.payment"].label
        XCTAssertTrue(paid.hasPrefix("Paid $") && !paid.contains("refunded"), "what was paid by card: \(paid)")
    }

    @MainActor
    func test03_PlayerCancels() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/b/\(env("VAMO_BOOKING_ID"))")
        let cancel = app.buttons["booking.cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 20), "the cancel button")
        cancel.tap()
        let confirm = app.alerts.buttons["Cancel booking"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the confirmation")
        confirm.tap()

        let headline = app.descendants(matching: .any)["booking.headline"]
        waitFor(headline, named: "booking headline", "label BEGINSWITH %@", "Cancelled")
        let payment = app.staticTexts["booking.payment"]
        if payment.exists { XCTAssertTrue(payment.label.contains("refunded"), "refund on the booking: \(payment.label)") }
    }

    @MainActor
    func test04_PlayerBooksPayAfter() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let book = app.buttons["book.submit"]
        XCTAssertTrue(book.waitForExistence(timeout: 20), "the book panel")
        payByCard(app)
        XCTAssertEqual(book.label, "Book (pay after)")
        book.tap()
        let headline = app.descendants(matching: .any)["booking.headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 20), "the booking screen")
        waitFor(headline, named: "booking headline", "label CONTAINS %@", "charged afterwards")
    }

    @MainActor
    private func toastText(_ app: XCUIApplication) -> String {
        let toast = app.buttons["toast"]
        XCTAssertTrue(toast.waitForExistence(timeout: 15), "the error toast")
        return toast.label
    }

    @MainActor
    private func publishSkippingAsked(_ app: XCUIApplication) {
        scrolledTo(app.buttons["Publish"], in: app).tap()
        let toast = app.buttons["toast"]
        var asked = 0
        while asked < 3 {
            let alert = app.alerts.firstMatch
            let deadline = Date().addingTimeInterval(20)
            while !alert.exists && !toast.exists && Date() < deadline { usleep(200_000) }
            guard alert.exists else { break }
            let skip = alert.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Skip")).firstMatch
            XCTAssertTrue(skip.exists, "server's skip choice: \(alert.label)")
            skip.tap()
            asked += 1
        }
        XCTAssertTrue(toastText(app).hasPrefix("Published"), "the published toast")
    }

    @MainActor
    private func openOtherWaysToPay(_ app: XCUIApplication) {
        let more = app.buttons["Pay another way"].firstMatch
        if more.exists || scrolledTo(more, in: app).exists { more.tap() }
    }

    private func dismissKeyboard(_ app: XCUIApplication) {
        guard app.keyboards.firstMatch.exists else { return }
        let toolbarDone = app.toolbars.buttons["Done"]
        if toolbarDone.exists { toolbarDone.tap(); return }
        for key in ["done", "Done", "Return", "return"] where app.keyboards.buttons[key].exists {
            app.keyboards.buttons[key].tap()
            return
        }
    }

    @MainActor
    private func scrolledTo(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
        if app.keyboards.firstMatch.exists && !(element.exists && [.textField, .textView, .secureTextField].contains(element.elementType)) { dismissKeyboard(app) }
        var tries = 0
        while !(element.exists && element.isHittable) && tries < 20 {
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.52))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)))
            tries += 1
        }
        return element
    }

    @MainActor
    func test05_CoachAddsStudent() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let picker = app.buttons["manage.addPlayer.picker"]
        XCTAssertTrue(picker.waitForExistence(timeout: 20), "the add-a-student picker")
        scrolledTo(picker, in: app).tap()
        let sarah = app.buttons["Sarah Patel"]
        XCTAssertTrue(sarah.waitForExistence(timeout: 5), "Sarah in the picker")
        sarah.tap()
        let weekly = app.switches["manage.addPlayer.weekly"]
        if weekly.exists, (weekly.value as? String) == "1" { weekly.tap() }
        scrolledTo(app.buttons["manage.addPlayer.add"], in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.hasPrefix("Added "), "toast: \(message)")
    }

    @MainActor
    func test06_CoachCannotOverlap() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        XCTAssertTrue(app.buttons["Message players"].waitForExistence(timeout: 20), "the session screen")
        let time = scrolledTo(app.datePickers["manage.time"], in: app)
        XCTAssertTrue(time.exists, "the time picker")
        time.tap()
        let minutes = app.pickerWheels.element(boundBy: 1)
        XCTAssertTrue(minutes.waitForExistence(timeout: 5), "the minute wheel")
        minutes.adjust(toPickerWheelValue: "30")
        app.navigationBars.firstMatch.tap()
        scrolledTo(app.buttons["manage.save"], in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.hasPrefix("You already have "), "toast: \(message)")
    }

    @MainActor
    func test07_CoachImportsContacts() {
        let run = env("VAMO_RUN")
        let app = launch(as: "alex@demo.vamoverse.app", open: "/crew")
        XCTAssertTrue(app.staticTexts["Students"].waitForExistence(timeout: 20), "the students screen")
        var field = app.textFields["crew.import.text"]
        var tries = 0
        while !field.exists && !app.textViews["crew.import.text"].exists && tries < 10 { app.swipeUp(); tries += 1 }
        if !field.exists { field = app.textViews["crew.import.text"] }
        XCTAssertTrue(field.waitForExistence(timeout: 5), "the paste field")
        scrolledTo(field, in: app).tap()
        let lines = ["Ella \(run), ella.\(run)@example.com", "Maya Lookup \(run), maya@demo.vamoverse.app", "Ray \(run), +1 415 555 \(env("VAMO_PHONE_SUFFIX"))"]
        field.typeText(lines.joined(separator: "\n"))
        let save = app.buttons["crew.import.save"]
        waitFor(save, named: "save button", "label == %@ AND isEnabled == true", "Save 3 invites")
        scrolledTo(save, in: app).tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 15), "the confirmation")
        XCTAssertTrue(alert.label.hasPrefix("Saved 3 invites"), "alert: \(alert.label)")
        alert.buttons["OK"].tap()
        XCTAssertTrue(text(containing: "Maya Lookup \(run)", in: app).waitForExistence(timeout: 10), "the invite list")
    }

    @MainActor
    func test08_CoachCannotDeleteAccount() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/settings/account")
        XCTAssertTrue(app.switches["account.notifyPush"].waitForExistence(timeout: 20), "the account screen")
        let delete = scrolledTo(app.buttons["account.delete"], in: app)
        XCTAssertTrue(delete.exists, "the delete button")
        delete.tap()
        let confirmField = app.textFields["reason.field"]
        XCTAssertTrue(confirmField.waitForExistence(timeout: 5), "the DELETE prompt")
        confirmField.typeText("DELETE")
        app.buttons["reason.confirm"].tap()
        let message = toastText(app)
        XCTAssertTrue(message.contains("Cancel your upcoming booked lessons first"), "toast: \(message)")
    }

    @MainActor
    func test09_ParentCannotRemoveJunior() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/settings/family")
        let remove = app.buttons["family.remove"].firstMatch
        XCTAssertTrue(remove.waitForExistence(timeout: 20), "Leo on the Family screen")
        remove.tap()
        let confirm = app.alerts.buttons["Remove"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the confirmation")
        confirm.tap()
        let toast = app.buttons["toast"]
        XCTAssertTrue(toast.waitForExistence(timeout: 15), "the error toast")
        XCTAssertTrue(toast.label.contains("Cancel this junior’s upcoming bookings first"), "toast: \(toast.label)")
        XCTAssertTrue(app.staticTexts["Leo Kim"].exists || app.otherElements["Leo Kim"].exists || remove.exists, "Leo is still listed")
    }

    @MainActor
    func test10_CoachAddsCertification() {
        let run = env("VAMO_RUN")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/settings/business")
        let save = app.buttons["certification.save"]
        XCTAssertTrue(app.navigationBars["Coaching & hitting"].waitForExistence(timeout: 20), "the business screen")
        let level = scrolledTo(app.textFields["Level (optional)"], in: app)
        XCTAssertTrue(level.exists, "the level field")
        level.tap()
        level.typeText("Run \(run)")
        waitFor(level, named: "the typed level", "value == %@", "Run \(run)", timeout: 5)
        let year = scrolledTo(app.textFields["Year earned"], in: app)
        year.tap()
        year.typeText("2018")
        scrolledTo(save, in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.contains("Certification saved"), "toast: \(message)")

        app.terminate()
        app = launch(as: "alex@demo.vamoverse.app", open: "/p/\(env("VAMO_SLUG"))")
        let list = app.descendants(matching: .any)["provider.certifications"]
        XCTAssertTrue(list.waitForExistence(timeout: 20), "the certifications on the public page")
        XCTAssertTrue(text(containing: "Self-reported", in: app).exists, "the self-reported caption")
        XCTAssertTrue(text(containing: "Run \(run) · 2018", in: app).waitForExistence(timeout: 15), "the new certification")
    }

    @MainActor
    func test11_CoachSendsPaymentReminder() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/money")
        let remind = app.buttons.matching(identifier: "money.remind").matching(NSPredicate(format: "label == %@", "Send reminder")).firstMatch
        XCTAssertTrue(remind.waitForExistence(timeout: 20), "a Send reminder button on Owed to you")
        scrolledTo(remind, in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.contains("Reminder sent"), "toast: \(message)")
        let reminded = app.buttons.matching(identifier: "money.remind").matching(NSPredicate(format: "label BEGINSWITH %@", "Reminded "))
        XCTAssertTrue(reminded.firstMatch.waitForExistence(timeout: 10), "a row switched to Reminded …")
        XCTAssertFalse(reminded.firstMatch.isEnabled, "the Reminded button is disabled")
    }

    @MainActor
    func test12_CoachExportsMonth() {
        let month = env("VAMO_MONTH")
        let app = launch(as: "alex@demo.vamoverse.app", open: "/money?month=\(month)")
        let summary = app.descendants(matching: .any)["money.monthSummary"]
        XCTAssertTrue(scrolledTo(summary, in: app).waitForExistence(timeout: 20), "the month's counts")
        XCTAssertTrue(summary.label.contains("lessons"), "summary: \(summary.label)")
        let refundRow = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "· Refunded $", "· given back")).firstMatch
        XCTAssertTrue(refundRow.waitForExistence(timeout: 5), "the refund row")
        app.swipeDown(); app.swipeDown()
        let export = app.buttons["money.export"]
        XCTAssertTrue(scrolledTo(export, in: app).waitForExistence(timeout: 5), "the CSV button")
        export.tap()
        let sheet = app.otherElements["ActivityListView"]
        let deadline = Date().addingTimeInterval(15)
        while !sheet.exists && !app.buttons["Save to Files"].exists && !app.cells["Save to Files"].exists && Date() < deadline { usleep(250_000) }
        XCTAssertTrue(sheet.exists || app.buttons["Save to Files"].exists || app.cells["Save to Files"].exists, "the share sheet")
    }

    @MainActor
    func test13_NewAccountVerifiesMobile() {
        let app = launch(fresh: true, as: "newbie@demo.vamoverse.app", autoVerify: false)
        let number = app.textFields["Mobile number"]
        XCTAssertTrue(number.waitForExistence(timeout: 20), "the verify-your-mobile screen")
        number.tap()
        number.typeText(env("VAMO_PHONE"))
        app.buttons["phone.send"].tap()
        let code = app.textFields["6-digit code"]
        XCTAssertTrue(code.waitForExistence(timeout: 15), "the code field")
        code.tap()
        code.typeText("000000")
        let adult = app.switches.containing(NSPredicate(format: "label CONTAINS %@", "18 or older")).firstMatch
        XCTAssertTrue(adult.waitForExistence(timeout: 20), "onboarding after verifying")
        let adultSwitch = adult.switches.firstMatch.exists ? adult.switches.firstMatch : adult
        if (adultSwitch.value as? String) != "1" { adultSwitch.tap() }
        waitFor(adultSwitch, named: "the 18+ switch", "value == %@", "1", timeout: 5)
        let ntrp = scrolledTo(app.textFields["NTRP (optional)"], in: app)
        XCTAssertTrue(ntrp.exists, "the level fields")
        ntrp.tap()
        ntrp.typeText("3.5")
        let no = app.buttons["No thanks"]
        XCTAssertTrue(scrolledTo(no, in: app).exists, "the texts question")
        no.tap()
        scrolledTo(app.buttons["onboarding.continue"], in: app).tap()
        XCTAssertTrue(app.tabBars.buttons["Home"].waitForExistence(timeout: 20), "the player tabs")
    }

    @MainActor
    func test14_PlayerAddsLevelAtSignIn() {
        let app = launch(fresh: true, as: "lee@demo.vamoverse.app", autoVerify: false)
        let ntrp = app.textFields["NTRP (optional)"]
        XCTAssertTrue(ntrp.waitForExistence(timeout: 20), "the level screen")
        XCTAssertTrue(scrolledTo(app.buttons["level.skip"], in: app).exists, "the I don’t play option")
        app.swipeDown(); app.swipeDown()
        ntrp.tap()
        ntrp.typeText("4")
        scrolledTo(app.buttons["level.save"], in: app).tap()
        XCTAssertTrue(app.tabBars.buttons["Home"].waitForExistence(timeout: 20), "in, past the level screen")
    }

    @MainActor
    func test15_ParentAddsJuniorWithLevel() {
        let name = "Mia \(env("VAMO_RUN"))"
        let app = launch(as: "dave@demo.vamoverse.app", open: "/settings/family")
        let field = app.textFields["Junior’s name"]
        XCTAssertTrue(scrolledTo(field, in: app).waitForExistence(timeout: 20), "the add-a-junior form")
        field.tap()
        field.typeText(name)
        let picker = scrolledTo(app.buttons["level.tier"], in: app)
        XCTAssertTrue(picker.exists, "the level picker")
        picker.tap()
        let orange = app.buttons["Orange ball"]
        XCTAssertTrue(orange.waitForExistence(timeout: 5), "kids’ levels for a junior")
        orange.tap()
        let consent = app.switches.containing(NSPredicate(format: "label CONTAINS %@", "parent or legal guardian")).firstMatch
        let consentSwitch = scrolledTo(consent, in: app).switches.firstMatch.exists ? consent.switches.firstMatch : consent
        if (consentSwitch.value as? String) != "1" { consentSwitch.tap() }
        let signature = scrolledTo(app.textFields["Type your full name to sign"], in: app)
        signature.tap()
        signature.typeText("Dave Kim")
        scrolledTo(app.buttons["Add junior"], in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.contains("Junior added"), "toast: \(message)")
    }

    @MainActor
    func test16_CoachCreatesCamp() {
        let title = "Camp \(env("VAMO_RUN"))"
        let app = launch(as: "alex@demo.vamoverse.app", open: "/events/new")
        let field = app.textFields["Title"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the camp form")
        field.tap()
        field.typeText(title)
        let price = scrolledTo(app.textFields["Price"], in: app)
        XCTAssertTrue(price.exists, "the price field")
        price.tap()
        price.typeText("350")
        scrolledTo(app.buttons["eventForm.save"], in: app).tap()
        XCTAssertTrue(toastText(app).localizedCaseInsensitiveContains("draft"), "the draft toast")
        let publish = app.buttons["event.publish"]
        XCTAssertTrue(publish.waitForExistence(timeout: 20), "Publish on the manage screen")
        publish.tap()
        XCTAssertTrue(toastText(app).contains("Published"), "the published toast")
    }

    @MainActor
    func test17_CoHostAcceptsInvite() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/events")
        let accept = app.buttons["Accept"].firstMatch
        XCTAssertTrue(accept.waitForExistence(timeout: 20), "the co-host invitation")
        accept.tap()
        XCTAssertTrue(toastText(app).contains("You’re a co-host"), "the accepted toast")
    }

    @MainActor
    func test19_HostTakesAttendance() {
        let event = env("VAMO_EVENT_ID")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(event)?tab=signups")
        let leo = app.descendants(matching: .any)["signup.Leo Kim"]
        XCTAssertTrue(leo.waitForExistence(timeout: 20), "Leo on the sign-up list")
        XCTAssertTrue(leo.staticTexts["No photos"].exists, "the No photos mark on Leo’s row")
        app.terminate()
        app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(event)/days/\(env("VAMO_DAY_ID"))")
        let control = app.segmentedControls["attendance.Leo Kim"]
        XCTAssertTrue(control.waitForExistence(timeout: 20), "Leo on the attendance list")
        control.buttons["Here"].tap()
        waitFor(control.buttons["Here"], named: "Here", "isSelected == true", timeout: 10)
    }

    @MainActor
    func test18_ParentSignsUpForCamp() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/e/\(env("VAMO_EVENT_ID"))")
        let signUp = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(signUp, in: app).waitForExistence(timeout: 20), "Sign up on the camp page")
        signUp.tap()
        let who = app.buttons["signup.player"]
        XCTAssertTrue(who.waitForExistence(timeout: 10), "who's attending")
        who.tap()
        let noah = app.buttons["Noah Kim"]
        XCTAssertTrue(noah.waitForExistence(timeout: 5), "Noah in the list")
        noah.tap()
        let option = app.buttons["signup.option.Whole week"]
        XCTAssertTrue(option.waitForExistence(timeout: 5), "the Whole week option")
        option.tap()
        let noPhotos = scrolledTo(app.buttons["No photos"], in: app)
        XCTAssertTrue(noPhotos.exists, "the photo question")
        noPhotos.tap()
        let agree = scrolledTo(app.switches["signup.agree"], in: app)
        XCTAssertTrue(agree.exists, "the waiver")
        let agreeSwitch = agree.switches.firstMatch.exists ? agree.switches.firstMatch : agree
        if (agreeSwitch.value as? String) != "1" { agreeSwitch.tap() }
        let card = scrolledTo(app.buttons["pay.option.card"], in: app)
        XCTAssertTrue(card.exists, "the card option")
        card.tap()
        let submit = scrolledTo(app.buttons["signup.submit"], in: app)
        waitFor(submit, named: "the sign-up button", "isEnabled == true AND label BEGINSWITH %@", "Sign up and pay")
        submit.tap()
        guard let complete = hosted({ $0.buttons["Complete"] }, in: app, timeout: 90) else { return XCTFail("the checkout page") }
        complete.tap()
        let headline = app.staticTexts["registration.headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 30), "the sign-up page after paying")
    }

    @MainActor
    func test20_ParentJoinsWaitlist() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/e/\(env("VAMO_EVENT_ID"))")
        let signUp = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(signUp, in: app).waitForExistence(timeout: 20), "Sign up on the camp page")
        signUp.tap()
        let who = app.buttons["signup.player"]
        XCTAssertTrue(who.waitForExistence(timeout: 10), "who's attending")
        who.tap()
        app.buttons["Leo Kim"].tap()
        let option = app.buttons["signup.option.Mon–Wed"]
        XCTAssertTrue(option.waitForExistence(timeout: 5), "the full Mon–Wed option")
        option.tap()
        scrolledTo(app.buttons["Yes, photos are fine"], in: app).tap()
        let agree = scrolledTo(app.switches["signup.agree"], in: app)
        let agreeSwitch = agree.switches.firstMatch.exists ? agree.switches.firstMatch : agree
        if (agreeSwitch.value as? String) != "1" { agreeSwitch.tap() }
        let venmo = scrolledTo(app.buttons["pay.option.venmo"], in: app)
        if venmo.exists { venmo.tap() }
        let submit = scrolledTo(app.buttons["signup.submit"], in: app)
        waitFor(submit, named: "the waitlist button", "isEnabled == true AND label == %@", "Join the waitlist")
        submit.tap()
        XCTAssertTrue(app.staticTexts["registration.headline"].waitForExistence(timeout: 20), "the sign-up page")
    }

    @MainActor
    func test21_PlayerResetsCalendarLink() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/settings/calendar")
        XCTAssertTrue(app.buttons["calendar.apple"].waitForExistence(timeout: 20), "the calendar sync screen")
        XCTAssertTrue(app.buttons["calendar.copy"].exists, "Copy link (the raw link stays hidden)")
        scrolledTo(app.buttons["calendar.reset"], in: app).tap()
        let confirm = app.alerts.buttons["Reset"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the reset confirmation")
        confirm.tap()
        XCTAssertTrue(toastText(app).contains("New link ready"), "the reset toast")
    }

    @MainActor
    func test22_PlayerEntersDoublesWithPartnerLink() {
        let app = launch(as: "lee@demo.vamoverse.app", open: "/e/\(env("VAMO_EVENT_ID"))?partner=\(env("VAMO_PARTNER_CODE"))")
        XCTAssertTrue(text(containing: "invited you to play", in: app).waitForExistence(timeout: 20), "the partner invitation")
        let signUp = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(signUp, in: app).exists, "Sign up")
        signUp.tap()
        let who = app.buttons["signup.player"]
        if who.waitForExistence(timeout: 5), !(who.label.contains("Lee")) {
            who.tap()
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Lee")).firstMatch.tap()
        }
        let option = app.buttons["signup.option.Open doubles"]
        XCTAssertTrue(option.waitForExistence(timeout: 10), "the doubles division")
        option.tap()
        let code = scrolledTo(app.textFields["Partner code"], in: app)
        XCTAssertTrue(code.exists, "the partner code, filled in from the link")
        scrolledTo(app.buttons["Yes, photos are fine"], in: app).tap()
        let submit = scrolledTo(app.buttons["signup.submit"], in: app)
        waitFor(submit, named: "the sign-up button", "isEnabled == true")
        submit.tap()
        XCTAssertTrue(app.staticTexts["registration.headline"].waitForExistence(timeout: 20), "the sign-up page")
    }

    @MainActor
    func test23_HostRunsDrawAndScores() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/e/\(env("VAMO_EVENT_ID"))/draws/\(env("VAMO_OPTION_ID"))")
        let generate = app.buttons["draw.generate"]
        XCTAssertTrue(generate.waitForExistence(timeout: 20), "Make draw")
        generate.tap()
        let publish = app.buttons["draw.publish"]
        XCTAssertTrue(publish.waitForExistence(timeout: 15), "Publish draw")
        publish.tap()
        XCTAssertTrue(toastText(app).contains("Draw published"), "the published toast")
        let time = scrolledTo(app.buttons["Time and court"].firstMatch, in: app)
        XCTAssertTrue(time.exists, "Time and court on the match")
        time.tap()
        let court = app.textFields["Court (optional)"]
        XCTAssertTrue(court.waitForExistence(timeout: 5), "the court field")
        court.tap()
        court.typeText("Court 1")
        waitFor(court, named: "the court field", "value == %@", "Court 1", timeout: 5)
        app.navigationBars.buttons["Save time and court"].tap()
        XCTAssertTrue(toastText(app).contains("Saved"), "the schedule toast")
        let score = scrolledTo(app.buttons["Time, court, result"].firstMatch, in: app)
        score.tap()
        let fields = app.textFields
        XCTAssertTrue(fields.element(boundBy: 0).waitForExistence(timeout: 5), "the set fields")
        for (i, value) in [(0, "6"), (1, "3"), (3, "6"), (4, "4")] {
            fields.element(boundBy: i).tap()
            fields.element(boundBy: i).typeText(value)
        }
        app.navigationBars.buttons["Save result"].tap()
        XCTAssertTrue(toastText(app).contains("Result saved"), "the result toast")
    }

    @MainActor
    private func waitForNewSessionForm(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.navigationBars["Add a lesson"].waitForExistence(timeout: 20), "the add a lesson form", file: file, line: line)
        let kind = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "What are you offering?")).firstMatch
        XCTAssertTrue(kind.waitForExistence(timeout: 20), "the loaded form", file: file, line: line)
    }

    @MainActor
    private func choose(_ option: String, in picker: String, app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let button = scrolledTo(app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", picker)).firstMatch, in: app)
        XCTAssertTrue(button.exists, "the \(picker) picker", file: file, line: line)
        button.tap()
        let item = app.buttons[option].exists ? app.buttons[option] : app.collectionViews.buttons[option]
        XCTAssertTrue(item.waitForExistence(timeout: 5), "\(option) in \(picker)", file: file, line: line)
        item.tap()
    }

    @MainActor
    private func replace(_ field: XCUIElement, with text: String) {
        let current = (field.value as? String) ?? ""
        if !current.isEmpty && !current.contains(" ") {
            field.tap()
            field.typeText(text)
            if (field.value as? String) == text { return }
            field.press(forDuration: 1.2)
            let selectAll = XCUIApplication().menuItems["Select All"]
            if selectAll.waitForExistence(timeout: 3) { selectAll.tap() } else { field.doubleTap() }
            field.typeText(text)
        } else {
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count + 2) + text)
        }
        waitFor(field, named: "the edited field", "value == %@", text, timeout: 5)
    }

    @MainActor
    private func payByCard(_ app: XCUIApplication) {
        let card = app.buttons["pay.option.card"]
        if card.waitForExistence(timeout: 2) { return card.tap() }
        let any = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "pay.option.")).firstMatch
        if any.exists { any.tap() }
    }

    @MainActor
    private func bookAndFinish(_ app: XCUIApplication, expect label: String? = nil) {
        let book = app.buttons["book.submit"]
        XCTAssertTrue(scrolledTo(book, in: app).waitForExistence(timeout: 20), "the book panel")
        payByCard(app)
        if let label { waitFor(book, named: "the book button", "label == %@", label) }
        let paying = book.label == "Book and pay"
        book.tap()
        if paying {
            guard let complete = hosted({ $0.buttons["Complete"] }, in: app, timeout: 90) else { return XCTFail("the checkout page") }
            complete.tap()
        }
        XCTAssertTrue(app.descendants(matching: .any)["booking.headline"].waitForExistence(timeout: 30), "the booking screen")
    }

    @MainActor
    func test24_ParentBooksJuniorFromCoachPage() {
        let app = launch(as: "ken@demo.vamoverse.app", open: "/p/\(env("VAMO_SLUG"))")
        XCTAssertTrue(app.descendants(matching: .any)["provider.certifications"].waitForExistence(timeout: 20), "certifications on the page")
        XCTAssertTrue(text(containing: "USPTA", in: app).exists, "the USPTA certification")
        XCTAssertTrue(text(containing: "Private $90", in: app).exists, "the private lesson price")
        XCTAssertTrue(text(containing: "Free cancellation up to 24 hours before", in: app).exists, "the cancellation rule")
        XCTAssertTrue(text(containing: "Central Park Tennis Center", in: app).exists || text(containing: "Fremont", in: app).exists, "where the coach teaches")
        let row = scrolledTo(app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Junior Development")).firstMatch, in: app)
        XCTAssertTrue(row.exists, "a Junior Development session to book")
        row.tap()
        let who = app.buttons["book.player"]
        XCTAssertTrue(scrolledTo(who, in: app).waitForExistence(timeout: 20), "who's playing")
        who.tap()
        let kai = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Kai Ito")).firstMatch
        XCTAssertTrue(kai.waitForExistence(timeout: 5), "Kai in the list")
        kai.tap()
        bookAndFinish(app)
        waitFor(app.descendants(matching: .any)["booking.headline"], named: "booking headline", "label CONTAINS %@", "Kai")
    }

    @MainActor
    func test25_CoachSetsRateAndOpensSlots() {
        let run = env("VAMO_RUN")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/settings/business")
        XCTAssertTrue(app.navigationBars["Coaching & hitting"].waitForExistence(timeout: 20), "the business screen")
        let rate = scrolledTo(app.textFields["Private lesson"], in: app)
        XCTAssertTrue(rate.exists, "the private lesson rate")
        XCTAssertEqual(rate.value as? String, "90", "the seeded private rate")
        replace(rate, with: "95")
        scrolledTo(app.buttons["Save settings"], in: app).tap()
        XCTAssertTrue(toastText(app).contains("Saved"), "the saved toast")

        app.terminate()
        app = launch(as: "alex@demo.vamoverse.app", open: "/offerings/new")
        waitForNewSessionForm(app)
        choose("Private lesson", in: "What are you offering?", app: app)
        replace(app.textFields["Title"], with: "Privates \(run)")
        let slots = scrolledTo(app.switches["offering.slots"], in: app)
        let slotsSwitch = slots.switches.firstMatch.exists ? slots.switches.firstMatch : slots
        if (slotsSwitch.value as? String) != "1" { slotsSwitch.tap() }
        let today = app.buttons[env("VAMO_WEEKDAY")]
        XCTAssertTrue(scrolledTo(today, in: app).exists, "the weekday buttons")
        if !today.isSelected { today.tap() }
        let price = scrolledTo(app.textFields.matching(NSPredicate(format: "placeholderValue == %@", "$0")).firstMatch, in: app)
        XCTAssertEqual(price.value as? String, "95", "the price comes from the new rate")
        publishSkippingAsked(app)
        XCTAssertTrue(app.staticTexts["offering.upcoming"].waitForExistence(timeout: 20), "the series with its upcoming slots")
    }

    @MainActor
    func test26_CoachAddsBundle() {
        let run = env("VAMO_RUN")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/settings/payouts")
        let name = app.textFields["Name"]
        XCTAssertTrue(scrolledTo(name, in: app).waitForExistence(timeout: 20), "the package form")
        name.tap()
        name.typeText("8 privates \(run)")
        let stepper = scrolledTo(app.steppers.containing(NSPredicate(format: "label BEGINSWITH %@", "Credits")).firstMatch, in: app)
        XCTAssertTrue(stepper.exists, "the credits stepper")
        stepper.buttons["Decrement"].tap()
        stepper.buttons["Decrement"].tap()
        waitFor(stepper, named: "credits", "label CONTAINS %@", "8", timeout: 5)
        let price = scrolledTo(app.textFields.matching(NSPredicate(format: "placeholderValue == %@", "$")).firstMatch, in: app)
        price.tap()
        price.typeText("680")
        scrolledTo(app.buttons["Add package"], in: app).tap()
        XCTAssertTrue(toastText(app).contains("Package saved"), "the saved toast")

        app.terminate()
        app = launch(as: "maya@demo.vamoverse.app", open: "/p/\(env("VAMO_SLUG"))")
        XCTAssertTrue(text(containing: "8 privates \(run)", in: app).waitForExistence(timeout: 40), "the bundle on the coach's page")
        XCTAssertTrue(text(containing: "8 credits · $85 each", in: app).exists, "the per-lesson price")
    }

    @MainActor
    func test27_PlayerBuysBundleAndUsesCredit() {
        var app = launch(as: "maya@demo.vamoverse.app", open: "/p/\(env("VAMO_SLUG"))")
        let buy = app.buttons["Buy $824.21"]
        XCTAssertTrue(buy.waitForExistence(timeout: 20), "Buy on the 10-lesson bundle")
        buy.tap()
        guard let complete = hosted({ $0.buttons["Complete"] }, in: app, timeout: 90) else { return XCTFail("the checkout page") }
        complete.tap()
        waitFor(buy, named: "the page after checkout", "isHittable == true", timeout: 30)

        app.terminate()
        app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let credit = app.switches.containing(NSPredicate(format: "label BEGINSWITH %@", "Use your package")).firstMatch
        XCTAssertTrue(scrolledTo(credit, in: app).waitForExistence(timeout: 20), "the use-a-credit switch")
        XCTAssertTrue(credit.label.contains("10 left"), "credits left: \(credit.label)")
        bookAndFinish(app)
        XCTAssertTrue(app.staticTexts["Paid with your package."].waitForExistence(timeout: 10), "paid with a credit")
    }

    @MainActor
    func test28_CoachMakesWeeklyRegular() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let picker = app.buttons["manage.addPlayer.picker"]
        XCTAssertTrue(picker.waitForExistence(timeout: 20), "the add-a-student picker")
        scrolledTo(picker, in: app).tap()
        let sarah = app.buttons["Sarah Patel"]
        XCTAssertTrue(sarah.waitForExistence(timeout: 5), "Sarah in the picker")
        sarah.tap()
        let weekly = scrolledTo(app.switches["manage.addPlayer.weekly"], in: app)
        let weeklySwitch = weekly.switches.firstMatch.exists ? weekly.switches.firstMatch : weekly
        if (weeklySwitch.value as? String) != "1" { weeklySwitch.tap() }
        waitFor(weeklySwitch, named: "Every week", "value == %@", "1", timeout: 5)
        scrolledTo(app.buttons["manage.addPlayer.add"], in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.hasPrefix("Added ") && message.contains(" lessons"), "a weekly regular is booked into more than one week: \(message)")
    }

    @MainActor
    func test29_CoachMarksNoShow() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let row = app.descendants(matching: .any)["roster.Maya Chen"]
        XCTAssertTrue(row.waitForExistence(timeout: 20), "Maya on the roster")
        let noShow = app.buttons["No-show"].firstMatch
        XCTAssertTrue(noShow.waitForExistence(timeout: 10), "the No-show button on a past lesson")
        noShow.tap()
        let confirm = app.alerts.firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the no-show confirm")
        XCTAssertTrue(confirm.label.hasPrefix("Mark Maya Chen as a no-show?"), "confirm: \(confirm.label)")
        confirm.buttons["No-show"].tap()
        let deadline = Date().addingTimeInterval(15)
        while app.buttons["No-show"].exists && Date() < deadline { usleep(250_000) }
        XCTAssertFalse(app.buttons["No-show"].exists, "Maya marked no-show")
    }

    @MainActor
    func test30_CoachCreatesClinic() {
        let run = env("VAMO_RUN")
        let app = launch(as: "alex@demo.vamoverse.app", open: "/offerings/new")
        waitForNewSessionForm(app)
        choose("Group lesson", in: "What are you offering?", app: app)
        replace(app.textFields["Title"], with: "Clinic \(run)")
        let day = app.buttons[env("VAMO_WEEKDAY")]
        XCTAssertTrue(scrolledTo(day, in: app).exists, "the weekday buttons")
        for label in ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] where app.buttons[label].isSelected != (label == env("VAMO_WEEKDAY")) {
            app.buttons[label].tap()
        }
        let price = scrolledTo(app.textFields.matching(NSPredicate(format: "placeholderValue == %@", "$0")).firstMatch, in: app)
        XCTAssertEqual(price.value as? String, "40", "the group clinic rate fills in")
        let stepper = scrolledTo(app.steppers.containing(NSPredicate(format: "label BEGINSWITH %@", "Players per lesson")).firstMatch, in: app)
        XCTAssertTrue(stepper.exists, "the capacity stepper")
        for _ in 0..<6 { stepper.buttons["Decrement"].tap() }
        waitFor(stepper, named: "capacity", "label CONTAINS %@", ": 2", timeout: 5)
        publishSkippingAsked(app)
        XCTAssertTrue(app.staticTexts["offering.upcoming"].waitForExistence(timeout: 20), "the series with its upcoming sessions")
    }

    @MainActor
    func test31_PlayersFillClinic() {
        for email in ["maya@demo.vamoverse.app", "sarah@demo.vamoverse.app"] {
            let app = launch(as: email, open: "/s/\(env("VAMO_SESSION_ID"))")
            bookAndFinish(app, expect: "Book and pay")
            waitFor(app.descendants(matching: .any)["booking.headline"], named: "booking headline", "label BEGINSWITH %@", "You’re booked")
            app.terminate()
        }
    }

    @MainActor
    func test32_PlayerJoinsClinicWaitlist() {
        let app = launch(as: "lee@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        XCTAssertTrue(app.staticTexts["This lesson is full"].waitForExistence(timeout: 20), "the full clinic")
        bookAndFinish(app, expect: "Join the waitlist")
    }

    @MainActor
    func test33_FreedSpotGoesToWaitlist() {
        var app = launch(as: "maya@demo.vamoverse.app", open: "/b/\(env("VAMO_BOOKING_ID"))")
        let cancel = app.buttons["booking.cancel"]
        XCTAssertTrue(scrolledTo(cancel, in: app).waitForExistence(timeout: 20), "the cancel button")
        cancel.tap()
        let confirm = app.alerts.buttons["Cancel booking"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the confirmation")
        confirm.tap()
        waitFor(app.descendants(matching: .any)["booking.headline"], named: "booking headline", "label BEGINSWITH %@", "Cancelled")

        app.terminate()
        app = launch(as: "lee@demo.vamoverse.app", open: "/b/\(env("VAMO_WAITLIST_BOOKING_ID"))")
        let pay = app.buttons["booking.pay"]
        XCTAssertTrue(scrolledTo(pay, in: app).waitForExistence(timeout: 20), "the offered spot with Pay to confirm")
        pay.tap()
        guard let complete = hosted({ $0.buttons["Complete"] }, in: app, timeout: 90) else { return XCTFail("the checkout page") }
        complete.tap()
        waitFor(app.descendants(matching: .any)["booking.headline"], named: "booking headline", "label BEGINSWITH %@", "You’re booked", timeout: 30)
    }

    @MainActor
    func test34_CoachMessagesClinic() {
        let body = "Court change \(env("VAMO_RUN")): we're on court 3"
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let button = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Message players")).firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 20), "Message players")
        button.tap()
        var composer = app.textViews["conversation.composer"]
        if !composer.waitForExistence(timeout: 15) { composer = app.textFields["conversation.composer"] }
        XCTAssertTrue(composer.waitForExistence(timeout: 5), "the clinic conversation")
        composer.tap()
        composer.typeText(body)
        let send = app.buttons.matching(NSPredicate(format: "label ==[c] %@ OR label CONTAINS[c] %@ OR identifier CONTAINS %@", "Send", "arrow", "arrow.up")).firstMatch
        XCTAssertTrue(send.exists, "the send button")
        send.tap()
        XCTAssertTrue(text(containing: "Court change \(env("VAMO_RUN"))", in: app).waitForExistence(timeout: 15), "the message in the conversation")
    }

    @MainActor
    func test35_CoachRainsOutDay() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        XCTAssertTrue(app.staticTexts["Details"].waitForExistence(timeout: 20), "the session screen")
        let rain = scrolledTo(app.buttons["Rain out the whole day"], in: app)
        XCTAssertTrue(rain.exists, "Rain out the whole day")
        rain.tap()
        let confirm = app.buttons["reason.confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the confirmation")
        XCTAssertEqual(confirm.label, "Rain out the whole day")
        confirm.tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "the rain-out result (sessions cancelled, players notified)")
        XCTAssertTrue(alert.label.hasPrefix("Cancelled"), "alert: \(alert.label)")
        alert.buttons["OK"].tap()
        XCTAssertTrue(app.buttons["Message players"].waitForExistence(timeout: 10), "still on the lesson after the rain-out")
    }

    @MainActor
    func test36_CoachSeesWeekAndCalendar() {
        var app = launch(as: "alex@demo.vamoverse.app")
        XCTAssertTrue(app.navigationBars["Calendar"].waitForExistence(timeout: 20), "the coach's calendar")
        for tab in ["Calendar", "Lessons", "Camps & tournaments", "Money"] { XCTAssertTrue(app.tabBars.buttons[tab].exists, "the \(tab) tab") }
        XCTAssertFalse(app.tabBars.buttons["Today"].exists || app.tabBars.buttons["Schedule"].exists, "Today and Schedule are gone")
        app.buttons["Today & tomorrow"].tap()
        XCTAssertTrue(text(containing: "Today · ", in: app).waitForExistence(timeout: 20), "the Today section")
        let tomorrow = text(containing: "Tomorrow · ", in: app)
        XCTAssertTrue(tomorrow.exists || scrolledTo(tomorrow, in: app).exists, "the Tomorrow section")
        app.buttons["By week"].tap()
        let thisWeek = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "This week · ")).firstMatch
        XCTAssertTrue(thisWeek.waitForExistence(timeout: 20), "the week cards")
        let nextWeek = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Next week · ")).firstMatch
        XCTAssertTrue(nextWeek.exists, "next week's card")
        nextWeek.tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "calendar.item").firstMatch.waitForExistence(timeout: 15), "next week's lessons in the week detail")
        let title = app.staticTexts["week.title"].label
        app.buttons["week.next"].tap()
        waitFor(app.staticTexts["week.title"], named: "the following week", "label != %@", title, timeout: 15)
        app.tabBars.buttons["Lessons"].tap()
        XCTAssertTrue(scrolledTo(text(containing: "3.5 Doubles Clinic", in: app), in: app).exists, "the weekly lessons")
        app.buttons["topbar.profile"].tap()
        XCTAssertTrue(app.buttons["Students"].waitForExistence(timeout: 5), "Students under the profile button")
        app.buttons["Students"].tap()
        XCTAssertTrue(app.navigationBars["Students"].waitForExistence(timeout: 15), "the students screen")
        app.terminate()
        app = launch(as: "alex@demo.vamoverse.app", open: "/settings/calendar")
        XCTAssertTrue(app.buttons["calendar.apple"].waitForExistence(timeout: 20), "the calendar sync screen")
        XCTAssertTrue(app.buttons["calendar.copy"].exists, "Copy link")
    }

    @MainActor
    func test37_CoachStartedSessionLimits() {
        var app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_LIVE_SESSION_ID"))")
        XCTAssertTrue(app.staticTexts["Details"].waitForExistence(timeout: 20), "the in-progress session")
        let cancel = scrolledTo(app.buttons["Cancel this lesson"], in: app)
        XCTAssertTrue(cancel.exists, "cancelling stays possible while it's in progress (rain mid-play)")
        XCTAssertFalse(app.staticTexts["Change this lesson"].exists, "no changes once it has started")
        XCTAssertFalse(app.buttons["Rain out the whole day"].exists, "no whole-day rain-out once it has started")
        cancel.tap()
        let title = app.staticTexts["reason.title"]
        XCTAssertTrue(title.waitForExistence(timeout: 5), "the cancel sheet")
        XCTAssertTrue(title.label.hasPrefix("Cancel "), "server's cancel text with the money outcome: \(title.label)")
        XCTAssertTrue(app.buttons["reason.confirm"].exists, "the confirm button")
        app.terminate()

        app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_ENDED_SESSION_ID"))")
        XCTAssertTrue(app.staticTexts["Details"].waitForExistence(timeout: 20), "the ended session")
        for _ in 0..<4 { app.swipeUp() }
        XCTAssertFalse(app.buttons["Cancel this lesson"].exists, "no cancelling once it has ended")
        XCTAssertFalse(app.staticTexts["Change this lesson"].exists, "no changes once it has ended")
        XCTAssertFalse(app.buttons["Rain out the whole day"].exists, "no whole-day rain-out once it has ended")
        XCTAssertEqual(app.buttons["Cancel the rest of today"].exists, env("VAMO_LATER_TODAY") == "1", "Cancel the rest of today only while later sessions remain today")
    }

    @MainActor
    func test38_CoachRateTooHigh() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/settings/business")
        XCTAssertTrue(app.navigationBars["Coaching & hitting"].waitForExistence(timeout: 20), "the business screen")
        let rate = scrolledTo(app.textFields["Private lesson"], in: app)
        XCTAssertEqual(rate.value as? String, env("VAMO_RATE"), "the current private rate")
        let semi = app.textFields["Semi-private lesson"]
        let lift = rate.frame.minY - 240
        if lift > 0 {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -lift)), withVelocity: .slow, thenHoldForDuration: 0.4)
        }
        for (i, price) in ["6800", "12345", "4275", "8899", "10050", "7720", "9590"].enumerated() {
            let field = i % 2 == 0 ? rate : semi
            XCTAssertTrue(field.isHittable, "the \(i % 2 == 0 ? "private" : "semi-private") rate on screen")
            field.tap()
            field.typeText(price)
            usleep(800_000)
            XCTAssertEqual(field.value as? String, price, "typing \(price) into a prefilled rate")
        }
        usleep(1_500_000)
        XCTAssertEqual(rate.value as? String, "9590", "the private rate keeps every digit")
        XCTAssertEqual(semi.value as? String, "7720", "the semi-private rate keeps every digit")
        scrolledTo(app.buttons["Save settings"], in: app).tap()
        let error = app.staticTexts["fieldError.ratePrivateCents"]
        XCTAssertTrue(error.waitForExistence(timeout: 10), "the message under the private rate")
        XCTAssertTrue(error.label.hasPrefix("That price looks too high"), "field error: \(error.label)")
    }

    @MainActor
    func test39_CoachSetsUpVenmoAndZelle() {
        let app = launch(as: "sam@demo.vamoverse.app", open: "/settings/getting-paid")
        XCTAssertTrue(app.navigationBars["Getting paid"].waitForExistence(timeout: 20), "the Getting paid screen")
        let handle = app.textFields["Venmo username"]
        XCTAssertTrue(handle.waitForExistence(timeout: 10), "the Venmo username field")
        handle.tap()
        handle.typeText("@sam-\(env("VAMO_RUN"))")
        scrolledTo(app.buttons["payHow.save"], in: app).tap()
        XCTAssertEqual(toastText(app), "Saved", "the saved toast")
        let pick = scrolledTo(app.buttons["payHow.zelle.pick"], in: app)
        XCTAssertTrue(pick.exists, "Upload QR code for Zelle")
        pick.tap()
        let picker = app.navigationBars["Photos"]
        XCTAssertTrue(picker.waitForExistence(timeout: 15), "the Photos picker")
        let newest = app.images.matching(identifier: "PXGGridLayout-Info").firstMatch
        XCTAssertTrue(newest.waitForExistence(timeout: 10), "the QR photo in the picker")
        for _ in 0..<5 where picker.exists {
            if newest.isHittable { newest.tap() }
            _ = picker.waitForNonExistence(timeout: 3)
        }
        XCTAssertFalse(picker.exists, "the picker closes after choosing the photo")
        XCTAssertEqual(toastText(app), "QR code saved", "the QR saved toast")
        XCTAssertTrue(scrolledTo(app.images["Zelle QR code"], in: app).exists, "the Zelle QR drawn from what the server read")
    }

    @MainActor
    private func waitForToastAllowingPhotos(_ app: XCUIApplication, _ expected: String, timeout: TimeInterval = 15) -> Bool {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let toast = app.buttons["toast"]
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if toast.exists && toast.label == expected { return true }
            for label in ["Allow", "Allow Access", "OK"] where springboard.buttons[label].exists { springboard.buttons[label].tap() }
            usleep(200_000)
        }
        return false
    }

    @MainActor
    func test40_ParentSaysTheyPaidByVenmo() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/b/\(env("VAMO_OWED_BOOKING_ID"))")
        let amount = app.staticTexts["howToPay.amount"]
        XCTAssertTrue(amount.waitForExistence(timeout: 30), "the How to pay card")
        XCTAssertTrue(amount.label.hasPrefix("$35 to "), "the amount owed: \(amount.label)")
        XCTAssertTrue(scrolledTo(app.buttons["howToPay.venmo"], in: app).exists, "Pay with Venmo")
        XCTAssertTrue(app.buttons["howToPay.showQr"].exists, "Show QR code (the coach uploaded a Venmo QR)")
        openOtherWaysToPay(app)
        scrolledTo(app.buttons["howToPay.copy.amount"], in: app).tap()
        let toast = app.buttons["toast"]
        waitFor(toast, named: "the copied toast", "label == %@", "Copied")
        scrolledTo(app.buttons["howToPay.saveQr"], in: app).tap()
        XCTAssertTrue(waitForToastAllowingPhotos(app, "Saved to Photos"), "the saved toast")
        XCTAssertTrue(app.staticTexts["howToPay.cash"].exists || scrolledTo(app.staticTexts["howToPay.cash"], in: app).exists, "the cash line")
        scrolledTo(app.buttons["howToPay.sent"], in: app).tap()
        let venmo = app.buttons["Venmo"].firstMatch
        if venmo.waitForExistence(timeout: 2) { venmo.tap() }
        let note = app.staticTexts["howToPay.sentNote"]
        XCTAssertTrue(note.waitForExistence(timeout: 20), "the sent note")
        XCTAssertTrue(note.label.contains("you paid $35 by Venmo. Waiting for "), note.label)
        XCTAssertFalse(app.buttons["howToPay.sent"].exists, "no second I’ve sent it")
    }

    @MainActor
    func test41_CoachSaysNotReceived() {
        var app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_OWED_SESSION_ID"))")
        let claim = app.staticTexts["roster.sentClaim"]
        XCTAssertTrue(claim.waitForExistence(timeout: 30) || scrolledTo(claim, in: app).exists, "the says they paid line")
        XCTAssertTrue(claim.label.hasPrefix("Says they sent $35 by Venmo · "), claim.label)
        XCTAssertFalse(app.buttons["roster.remind"].exists, "no reminder while a claim is open")
        let row = app.descendants(matching: .any)["roster.Leo Kim"]
        _ = scrolledTo(row, in: app)
        rowAction("notReceived", in: row, app: app).tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 5), "the confirm")
        XCTAssertEqual(alert.label, "Tell Leo Kim the money hasn’t arrived?")
        alert.buttons["Didn’t get it"].tap()
        waitFor(app.buttons["toast"], named: "the done toast", "label == %@", "We told Leo Kim it hasn’t arrived.")
        app.terminate()

        app = launch(as: "dave@demo.vamoverse.app", open: "/b/\(env("VAMO_OWED_BOOKING_ID"))")
        let line = app.staticTexts["howToPay.notReceived"]
        XCTAssertTrue(line.waitForExistence(timeout: 30), "the not received line")
        XCTAssertTrue(line.label.hasSuffix("says it hasn’t arrived yet"), line.label)
        XCTAssertTrue(scrolledTo(app.buttons["howToPay.sent"], in: app).exists, "I’ve sent it is back")
    }

    @MainActor
    func test42_ParentSaysSentForCamp() {
        var app = launch(as: "dave@demo.vamoverse.app", open: "/r/\(env("VAMO_REGISTRATION_ID"))")
        let amount = app.staticTexts["howToPay.amount"]
        XCTAssertTrue(amount.waitForExistence(timeout: 30) || scrolledTo(amount, in: app).exists, "the How to pay card")
        XCTAssertTrue(app.buttons["registration.payBalance"].exists || scrolledTo(app.buttons["registration.payBalance"], in: app).exists, "Pay by card too (the camp takes card)")
        scrolledTo(app.buttons["howToPay.sent"], in: app).tap()
        let note = app.staticTexts["howToPay.sentNote"]
        XCTAssertTrue(note.waitForExistence(timeout: 20) || scrolledTo(note, in: app).exists, "the sent note")
        XCTAssertTrue(note.label.contains(" by Venmo. Waiting for "), note.label)
        app.terminate()

        app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))?tab=signups")
        let mia = app.descendants(matching: .any)["signup.Mia Kim"]
        XCTAssertTrue(mia.waitForExistence(timeout: 30) || scrolledTo(mia, in: app).exists, "Mia's sign-up")
        let claim = mia.staticTexts["signup.sentClaim"]
        XCTAssertTrue(claim.exists || scrolledTo(claim, in: app).exists, "the says they paid line on Mia's sign-up")
        XCTAssertTrue(claim.label.hasPrefix("Says they sent ") && claim.label.contains(" by Venmo · "), claim.label)
        XCTAssertTrue(mia.buttons["notReceived"].exists, "Didn’t get it on Mia's sign-up")
        rowAction("Mark paid", in: mia, app: app).tap()
        let venmo = app.buttons["Venmo"].firstMatch
        XCTAssertTrue(venmo.waitForExistence(timeout: 5), "How did they pay?")
        venmo.tap()
        waitFor(app.buttons["toast"], named: "the marked paid toast", "label == %@", "Marked paid")
        let paid = app.descendants(matching: .any)["signup.Mia Kim"].staticTexts["signup.payment"]
        XCTAssertTrue(paid.waitForExistence(timeout: 15) || scrolledTo(paid, in: app).exists, "the paid method on Mia's sign-up")
        XCTAssertEqual(paid.label, "Paid · Venmo")
    }

    @MainActor
    func test43_PlayerSeesCardFirst() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/b/\(env("VAMO_FAILED_BOOKING_ID"))")
        let amount = app.staticTexts["howToPay.amount"]
        XCTAssertTrue(amount.waitForExistence(timeout: 30) || scrolledTo(amount, in: app).exists, "the How to pay card")
        let card = app.buttons["booking.payBalance"]
        XCTAssertTrue(card.exists, "Pay by card")
        XCTAssertTrue(card.label.hasPrefix("Pay $") && card.label.hasSuffix(" now"), card.label)
        XCTAssertLessThan(card.frame.minY, amount.frame.minY, "card comes before the other ways to pay")
        XCTAssertTrue(scrolledTo(app.buttons["howToPay.venmo"], in: app).exists, "Pay with Venmo after it")
    }

    @MainActor
    func test44_ParentSaysSentByZelle() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/b/\(env("VAMO_ZELLE_BOOKING_ID"))")
        let qr = app.images["howToPay.zelleQr"]
        XCTAssertTrue(qr.waitForExistence(timeout: 30) || scrolledTo(qr, in: app).exists, "the Zelle QR")
        openOtherWaysToPay(app)
        let venmo = scrolledTo(app.buttons["howToPay.venmo"], in: app)
        XCTAssertTrue(venmo.exists, "Venmo is still offered")
        XCTAssertLessThan(qr.frame.minY, venmo.frame.minY, "Zelle, the chosen method, comes first")
        scrolledTo(app.buttons["howToPay.sent"], in: app).tap()
        let zelle = app.buttons["Zelle"].firstMatch
        if zelle.waitForExistence(timeout: 2) { zelle.tap() }
        let note = app.staticTexts["howToPay.sentNote"]
        XCTAssertTrue(note.waitForExistence(timeout: 20) || scrolledTo(note, in: app).exists, "the sent note")
        XCTAssertTrue(note.label.contains(" by Zelle. Waiting for "), note.label)
    }

    @MainActor
    func test45_CoachNotReceivedOnMoney() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/money")
        let claim = app.staticTexts["money.sentClaim"]
        XCTAssertTrue(claim.waitForExistence(timeout: 30) || scrolledTo(claim, in: app).exists, "the says they paid line on Money")
        XCTAssertTrue(claim.label.hasPrefix("Says they sent $35 by Venmo"), claim.label)
        scrolledTo(app.buttons["notReceived"], in: app).tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 5), "the confirm")
        XCTAssertEqual(alert.label, "Tell Leo Kim the money hasn’t arrived?")
        alert.buttons["Didn’t get it"].tap()
        waitFor(app.buttons["toast"], named: "the done toast", "label == %@", "We told Leo Kim it hasn’t arrived.")
    }

    @MainActor
    func test46_HostSwitchesSignup() {
        let target = env("VAMO_TARGET")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))?tab=signups")
        let mia = app.descendants(matching: .any)["signup.Mia Kim"]
        XCTAssertTrue(mia.waitForExistence(timeout: 30) || scrolledTo(mia, in: app).exists, "Mia's sign-up")
        rowAction("Move…", in: mia, app: app).tap()
        let option = app.buttons["move.\(target)"]
        XCTAssertTrue(option.waitForExistence(timeout: 20), "the \(target) option")
        XCTAssertTrue(option.label.contains(env("VAMO_TARGET_PRICE")), option.label)
        option.tap()
        let full = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Full refund")).firstMatch
        XCTAssertTrue(full.waitForExistence(timeout: 5), "the full refund choice")
        XCTAssertTrue(app.buttons["No refund"].exists, "the no refund choice")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Per policy")).firstMatch.exists, "no separate Per policy when the policy gives everything back")
        full.tap()
        let toast = app.buttons["toast"]
        XCTAssertTrue(toast.waitForExistence(timeout: 20), "the switch summary toast")
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.navigationBars["Move Mia Kim"])
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 5), .completed, "the move sheet closed")
        app.terminate()

        app = launch(as: "dave@demo.vamoverse.app", open: "/r/\(env("VAMO_REGISTRATION_ID"))")
        let moved = app.buttons["registration.movedTo"]
        XCTAssertTrue(moved.waitForExistence(timeout: 30) || scrolledTo(moved, in: app).exists, "the Moved to line")
        XCTAssertEqual(moved.label, "Moved to \(target)")
        moved.tap()
        let amount = app.staticTexts["howToPay.amount"]
        XCTAssertTrue(amount.waitForExistence(timeout: 30) || scrolledTo(amount, in: app).exists, "How to pay on the new sign-up")
        XCTAssertTrue(amount.label.hasPrefix("\(env("VAMO_TARGET_PRICE")) to "), amount.label)
        XCTAssertTrue(app.buttons["registration.payBalance"].exists || scrolledTo(app.buttons["registration.payBalance"], in: app).exists, "Pay by card with the fee")
        XCTAssertFalse(app.staticTexts["howToPay.sentNote"].exists, "the old claim did not carry over")
    }

    @MainActor
    func test49_CoachAddsJuniorEveryWeek() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let picker = app.buttons["manage.addPlayer.picker"]
        XCTAssertTrue(picker.waitForExistence(timeout: 20), "the add-a-student picker")
        scrolledTo(picker, in: app).tap()
        let leo = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Leo Kim")).firstMatch
        XCTAssertTrue(leo.waitForExistence(timeout: 5), "Leo in the picker")
        leo.tap()
        let weekly = scrolledTo(app.switches["manage.addPlayer.weekly"], in: app)
        let weeklySwitch = weekly.switches.firstMatch.exists ? weekly.switches.firstMatch : weekly
        if (weeklySwitch.value as? String) != "1" { weeklySwitch.tap() }
        waitFor(weeklySwitch, named: "Every week", "value == %@", "1", timeout: 5)
        scrolledTo(app.buttons["manage.addPlayer.add"], in: app).tap()
        let message = toastText(app)
        XCTAssertTrue(message.hasPrefix("Added ") && message.contains(" lessons"), "Leo is added to every week: \(message)")
    }

    @MainActor
    func test50_ParentPicksHowToPayAndConfirmsAll() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/b/\(env("VAMO_BOOKING_ID"))")
        XCTAssertTrue(app.staticTexts["How will you pay?"].waitForExistence(timeout: 30), "the How will you pay? picker on the invite")
        for method in ["venmo", "zelle", "cash"] {
            XCTAssertTrue(scrolledTo(app.buttons["pay.option.\(method)"], in: app).exists, "\(method) is offered")
        }
        app.buttons["pay.option.venmo"].tap()
        XCTAssertTrue(app.buttons["pay.option.venmo"].isSelected, "Venmo is picked")
        let all = scrolledTo(app.buttons["booking.confirmAll"], in: app)
        XCTAssertTrue(all.exists && all.isEnabled, "Confirm all")
        all.tap()
        let headline = app.descendants(matching: .any)["booking.headline"]
        waitFor(headline, named: "the booked summary", "label CONTAINS %@", " lessons booked · ", timeout: 20)
        XCTAssertTrue(headline.label.contains("Pay Alex by Venmo before each lesson."), headline.label)
        XCTAssertTrue(scrolledTo(app.buttons["howToPay.venmo"], in: app).exists, "Venmo, the chosen way, is shown")
        XCTAssertFalse(app.images["howToPay.zelleQr"].exists, "the other ways wait behind Pay another way")
        openOtherWaysToPay(app)
        XCTAssertTrue(app.images["howToPay.zelleQr"].waitForExistence(timeout: 5) || scrolledTo(app.images["howToPay.zelleQr"], in: app).exists, "Zelle under Pay another way")
    }

    @MainActor
    func test51_CoachSetsDeadlineAndClearsMinAge() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))/edit")
        let minAge = app.textFields["Min age (optional)"].firstMatch
        XCTAssertTrue(minAge.waitForExistence(timeout: 20) || scrolledTo(minAge, in: app).exists, "the Min age box")
        XCTAssertEqual(minAge.value as? String, "8", "the saved min age")
        scrolledTo(minAge, in: app).tap()
        minAge.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3))
        dismissKeyboard(app)
        let deadline = scrolledTo(app.switches["Sign-up deadline (optional)"], in: app)
        let deadlineSwitch = deadline.switches.firstMatch.exists ? deadline.switches.firstMatch : deadline
        XCTAssertEqual(deadlineSwitch.value as? String, "0", "no deadline yet")
        deadlineSwitch.tap()
        scrolledTo(app.buttons["eventForm.save"], in: app).tap()
        XCTAssertTrue(toastText(app).hasPrefix("Saved"), "the saved toast")
        let edit = app.buttons["Edit camp or tournament"]
        XCTAssertTrue(edit.waitForExistence(timeout: 10) || scrolledTo(edit, in: app).exists, "back on the camp page after Save")
        scrolledTo(edit, in: app).tap()
        let reopenedAge = app.textFields["Min age (optional)"].firstMatch
        XCTAssertTrue(reopenedAge.waitForExistence(timeout: 20) || scrolledTo(reopenedAge, in: app).exists, "the Min age box after reopening")
        XCTAssertEqual((reopenedAge.value as? String) ?? "", "", "Min age stays empty")
        let reopened = scrolledTo(app.switches["Sign-up deadline (optional)"], in: app)
        let reopenedSwitch = reopened.switches.firstMatch.exists ? reopened.switches.firstMatch : reopened
        XCTAssertEqual(reopenedSwitch.value as? String, "1", "the deadline is still on after reopening")
    }

    @MainActor
    func test52_CoachStopsSeriesFromItsMenu() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let all = app.buttons["All lessons in this series"]
        XCTAssertTrue(all.waitForExistence(timeout: 20) || scrolledTo(all, in: app).exists, "All lessons in this series")
        all.tap()
        let menu = app.buttons["offering.menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 20), "the series menu at the top")
        menu.tap()
        let stop = app.buttons["Stop series"]
        XCTAssertTrue(stop.waitForExistence(timeout: 5), "Stop series in the menu")
        stop.tap()
        let confirm = app.alerts.firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 10), "the stop confirm")
        confirm.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ OR label ENDSWITH %@", "Stop", "and stop")).firstMatch.tap()
        let message = toastText(app)
        XCTAssertFalse(message.isEmpty, "a result message after stopping")
        XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["offering.menu"].exists, "left the stopped series")
        XCTAssertTrue(app.tabBars.buttons["Lessons"].isSelected, "on the Lessons tab")
    }

    @MainActor
    func test53_ParentSignsUpAnotherChild() {
        let app = launch(as: "ken@demo.vamoverse.app", open: "/r/\(env("VAMO_REGISTRATION_ID"))")
        let another = app.buttons["registration.another"]
        XCTAssertTrue(another.waitForExistence(timeout: 30) || scrolledTo(another, in: app).exists, "Sign up another child")
        another.tap()
        let who = app.descendants(matching: .any)["signup.player"].firstMatch
        XCTAssertTrue(who.waitForExistence(timeout: 20), "the same sign-up form opens")
        XCTAssertTrue(app.staticTexts[env("VAMO_EVENT_TITLE")].exists || app.navigationBars[env("VAMO_EVENT_TITLE")].exists, "for the same event")
        XCTAssertTrue(who.label.contains("Choose") || ((who.value as? String) ?? "").contains("Choose"), "nobody is selected: \(who.label)")
        XCTAssertFalse(app.tabBars.buttons["Find"].isSelected, "did not jump to Find")
    }

    @MainActor
    func test54_StudentPageShowsComingUpOnce() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/crew/\(env("VAMO_PLAYER_ID"))")
        let header = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Coming up · ")).firstMatch
        XCTAssertTrue(header.waitForExistence(timeout: 20) || scrolledTo(header, in: app).exists, "the Coming up section")
        XCTAssertTrue(app.descendants(matching: .any)["student.comingUp"].firstMatch.exists, "its lessons")
        XCTAssertFalse(app.staticTexts["Lessons"].exists, "the old Lessons list is gone, so nothing shows twice")
    }

    @MainActor
    func test55_BusySlotHasNoBookButton() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let busy = app.staticTexts["session.busy"]
        XCTAssertTrue(busy.waitForExistence(timeout: 20) || scrolledTo(busy, in: app).exists, "the coach-busy line")
        XCTAssertTrue(busy.label.contains("free then"), busy.label)
        XCTAssertFalse(app.buttons["book.submit"].exists, "no Book button when the coach is busy")
    }

    @MainActor
    func test56_CampSaveFromTopWithKeypadOpen() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))")
        let edit = app.buttons["Edit camp or tournament"]
        XCTAssertTrue(edit.waitForExistence(timeout: 30) || scrolledTo(edit, in: app).exists, "the camp page")
        scrolledTo(edit, in: app).tap()
        let minAge = app.textFields["Min age (optional)"].firstMatch
        XCTAssertTrue(minAge.waitForExistence(timeout: 20) || scrolledTo(minAge, in: app).exists, "the Min age box")
        scrolledTo(minAge, in: app).tap()
        minAge.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3))
        dismissKeyboard(app)
        let deadline = scrolledTo(app.switches["Sign-up deadline (optional)"], in: app)
        let deadlineSwitch = deadline.switches.firstMatch.exists ? deadline.switches.firstMatch : deadline
        deadlineSwitch.tap()
        let group = app.textFields.matching(NSPredicate(format: "label == %@ AND value == %@", "Spots in this group (optional)", "3")).firstMatch
        var ups = 0
        while !(group.exists && group.isHittable) && ups < 8 { app.swipeDown(); ups += 1 }
        XCTAssertTrue(group.exists, "the Whole week spots box")
        group.tap()
        group.typeText(XCUIKeyboardKey.delete.rawValue + "4")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "the number pad is still open, as in the coach's round")
        app.buttons["eventForm.saveTop"].tap()
        XCTAssertTrue(toastText(app).hasPrefix("Saved"), "the saved toast")
        XCTAssertTrue(app.buttons["Edit camp or tournament"].waitForExistence(timeout: 10), "back on the camp page and still responding")
        XCTAssertTrue(app.buttons["Edit camp or tournament"].isHittable, "the camp page answers taps")
    }

    @MainActor
    func test57_CoachChangesHowTheyPaid() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let row = app.descendants(matching: .any)["roster.\(env("VAMO_PLAYER"))"]
        XCTAssertTrue(row.waitForExistence(timeout: 20) || scrolledTo(row, in: app).exists, "the paid-outside player on the roster")
        rowAction("Change how they paid", in: row, app: app).tap()
        let choices = app.alerts.firstMatch
        XCTAssertTrue(choices.waitForExistence(timeout: 5), "the ways they could have paid")
        let zelle = choices.buttons["Zelle"]
        XCTAssertTrue(zelle.exists, "Zelle is offered")
        zelle.tap()
        let message = toastText(app)
        XCTAssertTrue(message.hasPrefix("Changed to Zelle"), "server's message: \(message)")
    }

    @MainActor
    func test48_TypedTextIsSavedExactly() {
        let run = env("VAMO_RUN")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))/edit")
        var description = app.textViews["Description (optional)"]
        if !description.waitForExistence(timeout: 20) { description = app.textFields["Description (optional)"] }
        XCTAssertTrue(scrolledTo(description, in: app).exists, "the description box")
        description.tap()
        description.typeText(" Exact \(run)")
        scrolledTo(app.buttons["eventForm.save"], in: app).tap()
        XCTAssertTrue(toastText(app).hasPrefix("Saved"), "the saved toast")
        app.terminate()

        app = launch(as: "alex@demo.vamoverse.app", open: "/messages/\(env("VAMO_THREAD_ID"))")
        var composer = app.textViews["conversation.composer"]
        if !composer.waitForExistence(timeout: 15) { composer = app.textFields["conversation.composer"] }
        XCTAssertTrue(composer.waitForExistence(timeout: 5), "the message box")
        composer.tap()
        composer.typeText("Exact \(run)")
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(text(containing: "Exact \(run)", in: app).waitForExistence(timeout: 15), "the sent message")
        app.terminate()

        app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        let cancel = scrolledTo(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cancel this ")).firstMatch, in: app)
        XCTAssertTrue(cancel.exists, "the cancel button")
        cancel.tap()
        let reason = app.textFields["reason.field"]
        XCTAssertTrue(reason.waitForExistence(timeout: 5), "the reason box in the cancel sheet")
        reason.tap()
        reason.typeText("Rain \(run)")
        let confirmCancel = app.buttons["reason.confirm"]
        XCTAssertTrue(confirmCancel.isHittable, "the confirm button sits above the keyboard")
        confirmCancel.tap()
        let done = app.alerts.firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 15), "the cancelled result")
    }

    @MainActor
    func test47_CancelCampRefundSent() {
        let paid = env("VAMO_PAID")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))")
        let cancel = app.buttons["Cancel the camp"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 30) || scrolledTo(cancel, in: app).exists, "Cancel the camp")
        scrolledTo(cancel, in: app).tap()
        let sheetConfirm = app.buttons["reason.confirm"]
        XCTAssertTrue(sheetConfirm.waitForExistence(timeout: 20), "the cancel confirm with the preview")
        let preview = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "You send back: Mia Kim \(paid) by Venmo")).firstMatch
        XCTAssertTrue(preview.exists, "the preview lists Mia to refund directly")
        XCTAssertEqual(sheetConfirm.label, "Cancel camp")
        sheetConfirm.tap()
        waitFor(app.buttons["toast"], named: "the cancelled summary", "label BEGINSWITH %@", "Event cancelled", timeout: 20)
        app.terminate()

        app = launch(as: "alex@demo.vamoverse.app", open: "/events/\(env("VAMO_EVENT_ID"))?tab=signups")
        let line = app.staticTexts["signup.refundDirect"]
        XCTAssertTrue(line.waitForExistence(timeout: 30) || scrolledTo(line, in: app).exists, "the refund directly line")
        XCTAssertEqual(line.label, "send \(paid) back by Venmo")
        let records = app.staticTexts.matching(NSPredicate(format: "identifier == %@ AND label BEGINSWITH %@", "signup.refundSent", "You sent \(paid) back by Venmo · "))
        let before = records.count
        scrolledTo(app.buttons["refundSent"], in: app).tap()
        let ask = app.alerts.firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 5), "the Refund sent confirm")
        XCTAssertEqual(ask.label, "Did you send Dave Kim \(paid) by Venmo?", "names the parent who paid")
        ask.buttons["Yes, sent"].tap()
        waitFor(app.buttons["toast"], named: "the refund sent toast", "label == %@", "Sent back")
        let added = NSPredicate(format: "count == %d", before + 1)
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: added, object: records)], timeout: 15), .completed, "a new refund sent record on Mia's row")
        let gone = NSPredicate(format: "exists == false")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: gone, object: app.staticTexts["signup.refundDirect"])], timeout: 15), .completed, "the line clears")
        app.terminate()

        app = launch(as: "dave@demo.vamoverse.app", open: "/r/\(env("VAMO_REGISTRATION_ID"))")
        let note = app.staticTexts["registration.refundSent"]
        XCTAssertTrue(note.waitForExistence(timeout: 30) || scrolledTo(note, in: app).exists, "the family sees the refund was sent")
        XCTAssertTrue(note.label.hasPrefix("Alex Rivera sent your \(paid) back by Venmo · "), note.label)
    }
}
