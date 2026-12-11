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
    private func launch(fresh: Bool = false, as email: String? = nil, open path: String? = nil, autoVerify: Bool = true, tokenSeconds: Int? = nil,
                        seedToken: String? = nil, firstLaunch: Bool? = nil, deviceTimeZone: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        if let deviceTimeZone { app.launchEnvironment["TZ"] = deviceTimeZone }
        var arguments = ["-VamoBaseURL", baseURL]
        if let seedToken { arguments += ["-VamoSeedToken", seedToken] }
        if let firstLaunch { arguments += ["-VamoHasLaunched", firstLaunch ? "NO" : "YES"] }
        if let tokenSeconds { arguments += ["-VamoTokenTTL", String(tokenSeconds)] }
        if !autoVerify { arguments += ["-VamoDevVerify", "NO"] }
        if fresh { arguments += ["-VamoResetSession", "YES"] }
        if let email { arguments += ["-VamoSignInAs", email] }
        if let path { arguments += ["-VamoOpenLink", path] }
        app.launchArguments = arguments
        app.launch()
        return app
    }

    @MainActor
    private func enterPhone(_ app: XCUIApplication, _ phone: String) {
        let field = app.textFields["signin.phone"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the mobile number field")
        focus(field, in: app)
        field.typeText(phone)
        app.buttons["signin.continue"].tap()
    }

    @MainActor
    private func signIn(_ app: XCUIApplication, phone: String, password: String) {
        enterPhone(app, phone)
        let field = app.secureTextFields["signin.password"]
        XCTAssertTrue(field.waitForExistence(timeout: 45), "the password step for an existing account")
        focus(field, in: app)
        field.typeText(password)
        app.buttons["signin.submit"].tap()
    }

    @MainActor
    private func enterCode(_ app: XCUIApplication) {
        let code = app.textFields["signin.code"]
        XCTAssertTrue(code.waitForExistence(timeout: 15), "the 6-digit code field")
        focus(code, in: app)
        code.typeText("000000")
    }

    @MainActor
    private func choosePassword(_ app: XCUIApplication, _ password: String, toast: String? = nil) {
        let field = app.secureTextFields["password.new"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the choose-a-password screen")
        let strongPassword = app.buttons["GenerateStrongPasswordButton"]
        for _ in 0..<3 {
            field.tap()
            if strongPassword.waitForExistence(timeout: 2) {
                app.buttons["xmark"].tap()
                _ = strongPassword.waitForNonExistence(timeout: 5)
                field.tap()
            }
            let typed = (field.value as? String)?.count ?? 0
            if typed > 0, (field.value as? String) != field.placeholderValue { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed)) }
            field.typeText(password)
            if (field.value as? String)?.count == password.count, !strongPassword.exists { break }
        }
        XCTAssertEqual((field.value as? String)?.count, password.count, "characters in the new password field")
        app.buttons["password.save"].tap()
        if let toast { waitFor(app.buttons["toast"], named: "the \(toast) notice", "label == %@", toast, timeout: 10) }
        let notNow = app.buttons["Not Now"]
        if notNow.waitForExistence(timeout: 5) { notNow.tap() }
    }

    @MainActor
    private func signUp(_ app: XCUIApplication, phone: String, password: String) {
        enterPhone(app, phone)
        enterCode(app)
        choosePassword(app, password)
    }

    @MainActor
    private func turnOn(_ toggle: XCUIElement, in app: XCUIApplication, named name: String) {
        let row = scrolledTo(toggle, in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10), name)
        let control = row.switches.firstMatch.exists ? row.switches.firstMatch : row
        if (control.value as? String) != "1" { control.tap() }
        waitFor(control, named: name, "value == %@", "1", timeout: 5)
    }

    @MainActor
    private func focus(_ field: XCUIElement, in app: XCUIApplication) {
        let focused = { (field.value(forKey: "hasKeyboardFocus") as? Bool) == true }
        for _ in 0..<4 {
            let notNow = app.buttons["Not Now"]
            if notNow.exists { notNow.tap() }
            if focused() { return }
            field.tap()
            let deadline = Date().addingTimeInterval(2)
            while Date() < deadline {
                if focused() { return }
                usleep(200_000)
            }
        }
    }

    @MainActor
    private func setUp(_ app: XCUIApplication, name: String, ntrp: String? = nil, kids: [(name: String, tier: String)] = [], coach: Bool = false) {
        let field = app.textFields["setup.name"]
        if !field.waitForExistence(timeout: 20) {
            for _ in 0..<6 where !field.isHittable { app.swipeDown() }
        }
        XCTAssertTrue(field.exists, "the setup page")
        for _ in 0..<6 where !field.isHittable { app.swipeDown() }
        focus(field, in: app)
        let typed = (field.value as? String) ?? ""
        if typed != field.placeholderValue, !typed.isEmpty { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed.count)) }
        field.typeText(name)
        turnOn(app.switches["setup.adult"], in: app, named: "I’m 18 or older")
        if let ntrp {
            turnOn(app.switches["setup.plays"], in: app, named: "I play")
            XCTAssertTrue(scrolledTo(app.staticTexts["level.intro"], in: app).exists, "Add at least one rating. No rating yet? Pick a level.")
            XCTAssertFalse(app.staticTexts["NTRP (optional)"].exists, "a rating isn't optional")
            let rating = scrolledTo(app.textFields["level.ntrp"], in: app)
            focus(rating, in: app)
            rating.typeText(ntrp)
        }
        if coach { turnOn(app.switches["setup.coach"], in: app, named: "I coach") }
        if !kids.isEmpty { turnOn(app.switches["setup.kids"], in: app, named: "I book for my kids") }
        for (index, kid) in kids.enumerated() {
            if index > 0 { scrolledTo(app.buttons["setup.addKid"], in: app).tap() }
            let kidName = scrolledTo(app.textFields["setup.kid.\(index).name"], in: app)
            XCTAssertTrue(kidName.waitForExistence(timeout: 5), "child \(index + 1)")
            focus(kidName, in: app)
            kidName.typeText(kid.name)
            scrolledTo(app.buttons["setup.kid.\(index).addBirth"], in: app).tap()
            scrolledTo(app.buttons["setup.kid.\(index).level.tier"], in: app).tap()
            let tier = app.buttons[kid.tier]
            XCTAssertTrue(tier.waitForExistence(timeout: 5), "the \(kid.tier) level")
            tier.tap()
            turnOn(app.switches["setup.kid.\(index).consent"], in: app, named: "guardian consent for \(kid.name)")
        }
        scrolledTo(app.buttons["onboarding.continue"], in: app).tap()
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
    private func completeCheckout(_ app: XCUIApplication) -> Bool {
        guard let complete = hosted({ $0.buttons["Complete"] }, in: app, timeout: 90) else { return false }
        for _ in 0..<3 {
            complete.tap()
            if complete.waitForNonExistence(timeout: 8) { return true }
        }
        return true
    }

    @MainActor
    private func waitFor(_ element: XCUIElement, named name: String, _ format: String, _ args: Any..., timeout: TimeInterval = 15,
                         file: StaticString = #filePath, line: UInt = #line) {
        let predicate = NSPredicate(format: format, argumentArray: args)
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if element.exists && predicate.evaluate(with: element) {
                if element.identifier == "toast" { toastIsAboveTheTabBar(XCUIApplication(), file: file, line: line) }
                return
            }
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
        signIn(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        XCTAssertTrue(app.navigationBars["Calendar"].waitForExistence(timeout: 15), "the player calendar")
        XCTAssertTrue(app.otherElements["tab.bar"].waitForExistence(timeout: 15), "the custom tab bar")
        XCTAssertEqual(["calendar", "chat", "find", "me"].map { app.buttons["tab.\($0)"].label }, ["Calendar", "Chat", "Find", "Me"], "the four tabs")

        app.terminate()
        let again = launch()
        XCTAssertTrue(again.navigationBars["Calendar"].waitForExistence(timeout: 15), "still signed in after relaunch")
    }

    @MainActor
    func test02_PlayerBooksAndPays() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let book = app.buttons["book.submit"]
        XCTAssertTrue(book.waitForExistence(timeout: 20), "the book panel")
        XCTAssertEqual(book.label, "Book and pay")
        book.tap()

        guard completeCheckout(app) else { return XCTFail("the checkout page") }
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
        XCTAssertEqual(cancel.label, "Cancel", "the button just says Cancel")
        cancel.tap()
        let rule = app.staticTexts["booking.cancelRule"]
        XCTAssertTrue(rule.waitForExistence(timeout: 5) && !rule.label.isEmpty, "one plain sentence before confirming")
        let confirm = app.buttons["booking.cancelConfirm"]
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
    private func toastText(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> String {
        let toast = app.buttons["toast"]
        XCTAssertTrue(toast.waitForExistence(timeout: 15), "the error toast", file: file, line: line)
        toastIsAboveTheTabBar(app, file: file, line: line)
        return toast.label
    }

    @MainActor
    private func toastIsAboveTheTabBar(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let toast = app.buttons["toast"]
        let tabBar = app.otherElements["tab.bar"]
        guard toast.exists else { return }
        XCTAssertTrue(tabBar.exists && tabBar.frame.height > 0, "the custom tab bar is present with the toast", file: file, line: line)
        XCTAssertLessThanOrEqual(toast.frame.maxY, tabBar.frame.minY + 1, "the toast (\(toast.frame)) is above the tab bar (\(tabBar.frame))", file: file, line: line)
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
        if toolbarDone.exists && toolbarDone.isHittable { toolbarDone.tap(); return }
        for key in ["done", "Done", "Return", "return"] {
            let button = app.keyboards.buttons[key]
            if button.exists && button.isHittable { button.tap(); return }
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
    private func slowlyScrolledTo(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
        _ = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "session.row.")).firstMatch.waitForExistence(timeout: 30)
        var tries = 0
        while !(element.exists && element.isHittable) && tries < 60 {
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)), withVelocity: .slow, thenHoldForDuration: 0.2)
            tries += 1
        }
        return element
    }

    @MainActor
    func test05_CoachAddsStudent() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        XCTAssertTrue(app.buttons["Message players"].waitForExistence(timeout: 20), "the session screen")
        let search = scrolledTo(app.textFields["manage.addPlayer.search"], in: app)
        XCTAssertTrue(search.exists, "the add-a-student search")
        search.tap()
        let weekly = app.switches["manage.addPlayer.weekly"]
        if weekly.exists, (weekly.value as? String) == "1" { weekly.tap() }
        scrolledTo(app.buttons["manage.addPlayer.row.Sarah Patel"], in: app).tap()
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
        let clash = app.alerts["You're busy then"]
        XCTAssertTrue(clash.waitForExistence(timeout: 10), "the clash dialog")
        clash.buttons["Move anyway"].tap()
        let message = toastText(app)
        XCTAssertTrue(message.hasPrefix("You already have "), "toast: \(message)")
    }

    @MainActor
    func test07a_ChatHeaderHasOnlyPlus() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/messages")
        XCTAssertTrue(app.buttons["chat.plus"].waitForExistence(timeout: 20), "the + on the Chat tab")
        XCTAssertFalse(app.buttons["chat.invite"].exists, "no Invite item on the Chat tab")
        XCTAssertFalse(app.navigationBars.buttons["Invite"].exists, "no Invite button in the Chat header")
    }

    @MainActor
    func test07_CoachImportsContacts() {
        let run = env("VAMO_RUN")
        let app = launch(as: "alex@demo.vamoverse.app", open: "/invite")
        XCTAssertTrue(app.navigationBars["Invite"].waitForExistence(timeout: 15), "the invite page")
        XCTAssertTrue(app.buttons["invite.share"].waitForExistence(timeout: 15), "the link to share")
        XCTAssertTrue(app.staticTexts["invite.link"].label.contains("?invite="), "the invite link carries the code: \(app.staticTexts["invite.link"].label)")
        XCTAssertTrue(app.images["invite.qr"].exists, "the QR code")
        XCTAssertFalse(app.staticTexts["Current"].exists, "no student list on the Invite page")
        let sendOnLoad = app.buttons["invite.phone.send"]
        XCTAssertTrue(app.otherElements["tab.bar"].exists, "the custom tab bar")
        XCTAssertTrue(sendOnLoad.exists && sendOnLoad.frame.maxY <= app.otherElements["tab.bar"].frame.minY,
                      "Send (\(sendOnLoad.frame)) shows above the tab bar (\(app.otherElements["tab.bar"].frame)) without scrolling")
        let phoneName = scrolledTo(app.textFields["invite.phone.name"], in: app)
        focus(phoneName, in: app)
        phoneName.typeText("Tess \(run)")
        let phone = app.textFields["invite.phone.number"]
        focus(phone, in: app)
        phone.typeText("41555501234567")
        dismissKeyboard(app)
        scrolledTo(app.buttons["invite.phone.send"], in: app).tap()
        let bad = app.staticTexts["invite.phone.error"]
        XCTAssertTrue(bad.waitForExistence(timeout: 15), "the bad number is called out on the row")
        XCTAssertEqual(bad.label, "Check the number for Tess \(run).")
        XCTAssertGreaterThan(bad.frame.minY, phone.frame.minY, "under the phone field")
        focus(phone, in: app)
        phone.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        phone.typeText("415555\(env("VAMO_PHONE_SUFFIX2"))")
        XCTAssertTrue(bad.waitForNonExistence(timeout: 5), "the message clears while fixing the number")
        dismissKeyboard(app)
        scrolledTo(app.buttons["invite.phone.send"], in: app).tap()
        waitFor(app.buttons["toast"], named: "the server's answer", "label == %@", "Invite sent by text.")
        XCTAssertTrue(scrolledTo(text(containing: "Tess \(run)", in: app), in: app).exists, "Tess under Not joined yet")
        var field = app.textFields["crew.import.text"]
        var tries = 0
        while !field.exists && !app.textViews["crew.import.text"].exists && tries < 10 { app.swipeUp(); tries += 1 }
        if !field.exists { field = app.textViews["crew.import.text"] }
        XCTAssertTrue(field.waitForExistence(timeout: 5), "the paste field")
        scrolledTo(field, in: app).tap()
        let lines = ["Ella \(run), ella.\(run)@example.com", "Maya Lookup \(run), maya@demo.vamoverse.app", "Ray \(run), +1 415 555 \(env("VAMO_PHONE_SUFFIX"))"]
        field.typeText(lines.joined(separator: "\n"))
        let save = scrolledTo(app.buttons["crew.import.save"], in: app)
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
        let app = launch(as: "alex@demo.vamoverse.app", open: "/settings/account#delete")
        XCTAssertTrue(app.navigationBars["Delete account"].waitForExistence(timeout: 20), "the standalone Delete page")
        XCTAssertFalse(app.switches["account.notifyPush"].exists, "no notification toggles on the Delete page")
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
        let kid = app.buttons["family.kid"].firstMatch
        XCTAssertTrue(kid.waitForExistence(timeout: 20), "the children on the Family index")
        kid.tap()
        let remove = app.buttons["family.remove"].firstMatch
        XCTAssertTrue(remove.waitForExistence(timeout: 20), "Leo on the Family screen")
        remove.tap()
        let refused = app.alerts.firstMatch
        XCTAssertTrue(refused.waitForExistence(timeout: 5), "an answer straight away")
        XCTAssertTrue(refused.label.hasPrefix("Can’t remove "), "blocked without a confirm first: \(refused.label)")
        XCTAssertTrue(refused.staticTexts.allElementsBoundByIndex.contains { $0.label.contains("coming up. Cancel them first") }, "says what’s coming up")
        XCTAssertFalse(refused.buttons["Remove"].exists, "no Remove in the blocked answer")
        refused.buttons["OK"].tap()
        XCTAssertTrue(remove.waitForExistence(timeout: 5), "the kid is still listed")
    }

    @MainActor
    func test10_CoachAddsCertification() {
        let run = env("VAMO_RUN")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/p/\(env("VAMO_SLUG"))")
        let save = app.buttons["certification.save"]
        let edit = app.buttons["public.edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 20), "Edit on your own public page")
        edit.tap()
        XCTAssertTrue(app.navigationBars["Edit page"].waitForExistence(timeout: 15), "the page editor")
        XCTAssertTrue(app.descendants(matching: .any)["public.bio"].waitForExistence(timeout: 15), "the bio")
        let level = scrolledTo(app.textFields["Level (optional)"], in: app)
        XCTAssertTrue(level.exists, "the level field")
        focus(level, in: app)
        level.typeText("Run \(run)")
        waitFor(level, named: "the typed level", "value == %@", "Run \(run)", timeout: 5)
        let year = scrolledTo(app.textFields["Year earned"], in: app)
        focus(year, in: app)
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
    func test13_NewAccountSignsUp() {
        let app = launch(fresh: true)
        let phone = "+1" + env("VAMO_PHONE")
        enterPhone(app, env("VAMO_PHONE"))
        enterCode(app)
        XCTAssertTrue(app.secureTextFields["password.new"].waitForExistence(timeout: 20), "the choose-a-password screen")
        XCTAssertTrue(app.navigationBars["Choose a password"].exists, "sign-up says Choose a password")
        XCTAssertTrue(app.buttons["signin.differentNumber"].exists, "Not you? Use a different number")
        XCTAssertFalse(app.buttons["Sign out"].exists, "no red Sign out mid-sign-up")
        sleep(6)
        XCTAssertLessThanOrEqual(devCount(phone: phone, seconds: 6), 3, "the app sits quietly on Set password")
        choosePassword(app, env("VAMO_PASSWORD"))
        XCTAssertTrue(app.textFields["setup.name"].waitForExistence(timeout: 20), "the setup page")
        sleep(6)
        XCTAssertLessThanOrEqual(devCount(phone: phone, seconds: 6), 3, "the app sits quietly on Setup")
        XCTAssertFalse(app.buttons["No thanks"].exists, "no texts question")
        XCTAssertFalse(app.buttons["Sign out"].exists, "no red Sign out on setup")
        if app.buttons["Not Now"].exists { app.buttons["Not Now"].tap() }
        XCTAssertTrue(scrolledTo(app.buttons["signin.differentNumber"], in: app).exists, "Not you? Use a different number on setup")
        let name = app.textFields["setup.name"]
        for _ in 0..<6 where !name.isHittable { app.swipeDown() }
        focus(name, in: app)
        name.typeText("Nina Park")
        let handle = app.textFields["setup.username"]
        waitFor(handle, named: "the suggested username", "value BEGINSWITH %@", "ninapark")
        let suggested = (handle.value as? String) ?? ""
        scrolledTo(app.buttons["onboarding.continue"], in: app).tap()
        let problem = app.staticTexts.matching(NSPredicate(format: "identifier IN %@", ["setup.fieldError", "setup.error"])).firstMatch
        XCTAssertTrue(problem.waitForExistence(timeout: 15), "the server says what's missing")
        turnOn(app.switches["setup.adult"], in: app, named: "I’m 18 or older")
        XCTAssertTrue(problem.waitForNonExistence(timeout: 5), "the error goes once the form changes")
        setUp(app, name: "Nina Park", ntrp: "3.5")
        XCTAssertTrue(app.buttons["tab.calendar"].waitForExistence(timeout: 20), "the player tabs")
        app.buttons["tab.me"].tap()
        let me = app.buttons["me.name"]
        XCTAssertTrue(me.waitForExistence(timeout: 20), "the name in Me")
        XCTAssertTrue(me.label.contains("@\(suggested)"), "the suggested username was kept: \(me.label)")
    }

    @MainActor
    func test14_PlayerResetsPassword() {
        let app = launch(fresh: true)
        enterPhone(app, env("VAMO_PHONE"))
        let forgot = app.buttons["signin.forgot"]
        XCTAssertTrue(forgot.waitForExistence(timeout: 15), "Forgot password? on the password step")
        forgot.tap()
        enterCode(app)
        XCTAssertTrue(app.navigationBars["Set a new password"].waitForExistence(timeout: 20), "a reset says Set a new password")
        choosePassword(app, env("VAMO_NEW_PASSWORD"), toast: "Password changed")
        XCTAssertTrue(app.otherElements["tab.bar"].waitForExistence(timeout: 20), "signed in with the new password")
        app.terminate()

        let again = launch(fresh: true)
        signIn(again, phone: env("VAMO_PHONE"), password: env("VAMO_NEW_PASSWORD"))
        XCTAssertTrue(again.otherElements["tab.bar"].waitForExistence(timeout: 20), "the new password works")
    }

    @MainActor
    func test15_ParentSetsUpWithTwoKids() {
        let app = launch(fresh: true)
        signUp(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        setUp(app, name: "Dana \(env("VAMO_RUN"))", kids: [("Mia \(env("VAMO_RUN"))", "Orange ball"), ("Leo \(env("VAMO_RUN"))", "Red ball")])
        XCTAssertTrue(app.buttons["tab.calendar"].waitForExistence(timeout: 20), "in, with both kids added")
    }

    @MainActor
    func test16_CoachCreatesCamp() {
        let title = "Camp \(env("VAMO_RUN"))"
        let app = launch(as: "alex@demo.vamoverse.app", open: "/events/new")
        let field = app.textFields["Title"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the camp form")
        focus(field, in: app)
        field.typeText(title)
        let price = scrolledTo(app.textFields["Price"], in: app)
        XCTAssertTrue(price.exists, "the price field")
        focus(price, in: app)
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
        let app = launch(as: "sam@demo.vamoverse.app", open: "/events")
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
        let noah = app.buttons["signup.player.Noah Kim"]
        XCTAssertTrue(noah.waitForExistence(timeout: 10), "Noah in who's attending")
        if !noah.isSelected { noah.tap() }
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
        waitFor(submit, named: "the sign-up button", "isEnabled == true AND label BEGINSWITH %@", "Register and pay")
        submit.tap()
        guard completeCheckout(app) else { return XCTFail("the checkout page") }
        let headline = app.staticTexts["registration.headline"]
        XCTAssertTrue(headline.waitForExistence(timeout: 30), "the sign-up page after paying")
    }

    @MainActor
    func test20_ParentJoinsWaitlist() {
        let app = launch(as: env("VAMO_PARENT_EMAIL"), open: "/e/\(env("VAMO_EVENT_ID"))")
        let signUp = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(signUp, in: app).waitForExistence(timeout: 20), "Sign up on the camp page")
        signUp.tap()
        let kid = app.buttons["signup.player.\(env("VAMO_KID"))"]
        XCTAssertTrue(kid.waitForExistence(timeout: 10), "\(env("VAMO_KID")) in who's attending")
        if !kid.isSelected { kid.tap() }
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
        XCTAssertTrue(app.buttons["calendar.copy"].exists || scrolledTo(app.buttons["calendar.copy"], in: app).exists, "Copy link (the raw link stays hidden)")
        XCTAssertTrue(app.staticTexts["calendar.outlook.instruction"].exists || scrolledTo(app.staticTexts["calendar.outlook.instruction"], in: app).exists, "the Outlook instruction beside Copy link")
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
        let lee = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "signup.player.Lee")).firstMatch
        if lee.waitForExistence(timeout: 5), !lee.isSelected { lee.tap() }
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
        focus(court, in: app)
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
        let players = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "book.player."))
        if players.count > 0, !app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND selected == true", "book.player.")).firstMatch.exists {
            XCTAssertEqual(book.label, "Pick who’s playing", "nobody is ticked when several can play")
            players.firstMatch.tap()
        }
        payByCard(app)
        if let label { waitFor(book, named: "the book button", "label == %@", label) }
        let paying = book.label == "Book and pay"
        book.tap()
        let headline = app.descendants(matching: .any)["booking.headline"]
        if paying || hosted({ $0.buttons["Complete"] }, in: app, timeout: 6) != nil {
            guard completeCheckout(app) else { return XCTFail("the checkout page") }
        }
        XCTAssertTrue(headline.waitForExistence(timeout: 30), "the booking screen")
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
        let kai = app.buttons["book.player.Kai Ito"]
        XCTAssertTrue(scrolledTo(kai, in: app).waitForExistence(timeout: 20), "Kai in who's playing")
        if !kai.isSelected { kai.tap() }
        bookAndFinish(app)
        waitFor(app.descendants(matching: .any)["booking.headline"], named: "booking headline", "label CONTAINS %@", "Kai")
    }

    @MainActor
    func test25_CoachSetsRateAndOpensSlots() {
        let run = env("VAMO_RUN")
        var app = launch(as: "alex@demo.vamoverse.app", open: "/settings/business")
        XCTAssertTrue(app.navigationBars["Coaching & paid hitting"].waitForExistence(timeout: 20), "the business screen")
        let rate = scrolledTo(app.textFields["Private lesson"], in: app)
        XCTAssertTrue(rate.exists, "the private lesson rate")
        let current = rate.value as? String
        XCTAssertTrue(current == "90" || current == "95", "the seeded private rate (or 95 from a first try): \(current ?? "")")
        if current != "95" {
            replace(rate, with: "95")
            scrolledTo(app.buttons["Save settings"], in: app).tap()
            XCTAssertTrue(toastText(app).contains("Saved"), "the saved toast")
        }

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
        focus(name, in: app)
        name.typeText("8 privates \(run)")
        let stepper = scrolledTo(app.steppers.containing(NSPredicate(format: "label BEGINSWITH %@", "Credits")).firstMatch, in: app)
        XCTAssertTrue(stepper.exists, "the credits stepper")
        stepper.buttons["Decrement"].tap()
        stepper.buttons["Decrement"].tap()
        waitFor(stepper, named: "credits", "label CONTAINS %@", "8", timeout: 5)
        let price = scrolledTo(app.textFields.matching(NSPredicate(format: "placeholderValue == %@", "$")).firstMatch, in: app)
        focus(price, in: app)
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
        guard completeCheckout(app) else { return XCTFail("the checkout page") }
        waitFor(buy, named: "the page after checkout", "isHittable == true", timeout: 30)

        app.terminate()
        app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let credit = app.switches.containing(NSPredicate(format: "label BEGINSWITH %@", "Use your package")).firstMatch
        XCTAssertTrue(scrolledTo(credit, in: app).waitForExistence(timeout: 20), "the use-a-credit switch")
        XCTAssertTrue(credit.label.contains("10 left"), "credits left: \(credit.label)")
        bookAndFinish(app)
        XCTAssertTrue(app.staticTexts["Prepaid"].waitForExistence(timeout: 10), "paid with a prepaid lesson")
    }

    @MainActor
    func test28_CoachMakesWeeklyRegular() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_SESSION_ID"))")
        XCTAssertTrue(app.buttons["Message players"].waitForExistence(timeout: 20), "the session screen")
        let search = scrolledTo(app.textFields["manage.addPlayer.search"], in: app)
        XCTAssertTrue(search.exists, "the add-a-student search")
        search.tap()
        let weekly = scrolledTo(app.switches["manage.addPlayer.weekly"], in: app)
        let weeklySwitch = weekly.switches.firstMatch.exists ? weekly.switches.firstMatch : weekly
        if (weeklySwitch.value as? String) != "1" { weeklySwitch.tap() }
        waitFor(weeklySwitch, named: "Every week", "value == %@", "1", timeout: 5)
        scrolledTo(app.buttons["manage.addPlayer.row.Sarah Patel"], in: app).tap()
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
        let confirm = app.staticTexts["row.confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the no-show confirm in the page")
        XCTAssertTrue(confirm.label.hasPrefix("Mark Maya"), "confirm: \(confirm.label)")
        app.buttons["row.confirm.yes"].tap()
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
        let confirm = app.buttons["booking.cancelConfirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5) || scrolledTo(confirm, in: app).exists, "the confirmation")
        confirm.tap()
        waitFor(app.descendants(matching: .any)["booking.headline"], named: "booking headline", "label BEGINSWITH %@", "Cancelled")

        app.terminate()
        app = launch(as: "lee@demo.vamoverse.app", open: "/b/\(env("VAMO_WAITLIST_BOOKING_ID"))")
        let pay = app.buttons["booking.pay"]
        XCTAssertTrue(scrolledTo(pay, in: app).waitForExistence(timeout: 20), "the offered spot with Pay to confirm")
        pay.tap()
        guard completeCheckout(app) else { return XCTFail("the checkout page") }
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
        focus(composer, in: app)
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
        let rain = scrolledTo(app.buttons["manage.cancelDay"], in: app)
        XCTAssertTrue(rain.exists, "Cancel day")
        XCTAssertEqual(rain.label, "Cancel day")
        XCTAssertGreaterThanOrEqual(rain.frame.height, 44, "Cancel day is easy to tap")
        let tabBar = app.otherElements["tab.bar"]
        if tabBar.exists { XCTAssertLessThanOrEqual(rain.frame.maxY, tabBar.frame.minY, "Cancel day is not under the tab bar") }
        rain.tap()
        let item = app.descendants(matching: .any)["cancelDay.item"].firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 20), "the day's lessons listed before cancelling")
        XCTAssertTrue(item.label.contains("Sarah") || item.label.contains("Lee"), "first names on the lesson: \(item.label)")
        let told = app.staticTexts["cancelDay.text"]
        XCTAssertTrue(told.exists && told.label.contains("famil"), "who is told and refunded: \(told.label)")
        XCTAssertTrue(app.textFields["Reason (shared with everyone)"].exists || app.textViews["Reason (shared with everyone)"].exists, "the server's reason label")
        let confirm = scrolledTo(app.buttons["cancelDay.confirm"], in: app)
        XCTAssertEqual(confirm.label, "Cancel day")
        confirm.tap()
        waitFor(app.buttons["toast"], named: "the server's day-cancel answer", "label BEGINSWITH %@", "Cancelled", timeout: 20)
        XCTAssertTrue(app.descendants(matching: .any)["manage.cancelled"].waitForExistence(timeout: 15), "back on the lesson, now marked Cancelled")
        XCTAssertFalse(app.buttons["Message players"].exists, "no Message players on a cancelled lesson")
        XCTAssertFalse(app.buttons["Edit details"].exists, "no Edit details on a cancelled lesson")
    }

    @MainActor
    func test36_CoachSeesWeekAndCalendar() {
        var app = launch(as: "alex@demo.vamoverse.app")
        XCTAssertTrue(app.navigationBars["Calendar"].waitForExistence(timeout: 20), "the coach's calendar")
        XCTAssertEqual(["calendar", "chat", "find", "me"].map { app.buttons["tab.\($0)"].label }, ["Calendar", "Chat", "Find", "Me"], "the same four tabs as everyone")
        XCTAssertGreaterThanOrEqual(app.navigationBars["Calendar"].staticTexts["Calendar"].frame.width, 60, "the Calendar title isn’t cut off")
        app.buttons["Today & tomorrow"].tap()
        XCTAssertTrue(text(containing: "Today · ", in: app).waitForExistence(timeout: 20), "the Today section")
        let tomorrow = text(containing: "Tomorrow · ", in: app)
        XCTAssertTrue(tomorrow.exists || scrolledTo(tomorrow, in: app).exists, "the Tomorrow section")
        app.buttons["By week"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "To do")).firstMatch.waitForExistence(timeout: 20), "To do on the week view too")
        let thisWeek = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "This week · ")).firstMatch
        XCTAssertTrue(thisWeek.waitForExistence(timeout: 5) || scrolledTo(thisWeek, in: app).exists, "the week cards")
        let nextWeek = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Next week · ")).firstMatch
        XCTAssertTrue(nextWeek.exists || scrolledTo(nextWeek, in: app).exists, "next week's card")
        nextWeek.tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "calendar.item").firstMatch.waitForExistence(timeout: 15), "next week's lessons in the week detail")
        let title = app.staticTexts["week.title"].label
        app.buttons["week.next"].tap()
        waitFor(app.staticTexts["week.title"], named: "the following week", "label != %@", title, timeout: 15)
        app.buttons["tab.me"].tap()
        XCTAssertTrue(app.navigationBars["Me"].waitForExistence(timeout: 15), "the Me tab")
        let lessons = app.buttons["me.lessons"]
        XCTAssertTrue(lessons.waitForExistence(timeout: 15) || scrolledTo(lessons, in: app).exists, "Lessons in Me")
        scrolledTo(lessons, in: app).tap()
        XCTAssertTrue(app.navigationBars["Lessons"].waitForExistence(timeout: 15), "the Lessons page")
        XCTAssertTrue(app.staticTexts["Current"].waitForExistence(timeout: 15), "current lessons")
        XCTAssertTrue(scrolledTo(text(containing: "3.5 Doubles Clinic", in: app), in: app).exists, "the weekly clinic")
        XCTAssertTrue(scrolledTo(app.buttons.matching(identifier: "lessons.event").firstMatch, in: app).exists, "camps and tournaments in the same list")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let money = app.buttons["me.money"]
        XCTAssertTrue(money.waitForExistence(timeout: 15) || scrolledTo(money, in: app).exists, "Money in Me")
        scrolledTo(money, in: app).tap()
        let entry = app.buttons["money.howIGetPaid"]
        XCTAssertTrue(entry.waitForExistence(timeout: 20), "the How I get paid row on Money")
        XCTAssertFalse(app.segmentedControls["money.part"].buttons["How you get paid"].exists, "no legacy How you get paid segment")
        entry.tap()
        XCTAssertTrue(app.navigationBars["How I get paid"].waitForExistence(timeout: 15), "the How I get paid summary")
        scrolledTo(app.buttons["getpaid.edit"], in: app).tap()
        XCTAssertTrue(scrolledTo(app.buttons["Card payments"], in: app).waitForExistence(timeout: 20), "the existing editor behind Edit payment methods")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["How I get paid"].waitForExistence(timeout: 15), "back on the summary")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.descendants(matching: .any)["money.period"].waitForExistence(timeout: 20), "back to You get paid")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.descendants(matching: .any)["me.header"].waitForExistence(timeout: 15), "the name and @username at the top")
        openSettings(app)
        XCTAssertTrue(app.buttons["me.calendarSync"].exists || scrolledTo(app.buttons["me.calendarSync"], in: app).exists, "Calendar sync in Settings")
        XCTAssertTrue(scrolledTo(app.buttons["settings.signOut"], in: app).exists, "Sign out in Settings")
        XCTAssertTrue(scrolledTo(app.buttons["me.delete"], in: app).exists, "Delete account after Sign out")
        XCTAssertLessThan(app.buttons["settings.signOut"].frame.minY, app.buttons["me.delete"].frame.minY, "Sign out comes before Delete account")
        XCTAssertFalse(app.buttons["topbar.profile"].exists || app.buttons["topbar.messages"].exists, "no person or messages buttons in the top bar")
        app.terminate()
        app = launch(as: "alex@demo.vamoverse.app", open: "/settings/calendar")
        XCTAssertTrue(app.buttons["calendar.apple"].waitForExistence(timeout: 20), "the calendar sync screen")
        XCTAssertTrue(app.buttons["calendar.copy"].exists || scrolledTo(app.buttons["calendar.copy"], in: app).exists, "Copy link")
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
        XCTAssertTrue(app.navigationBars["Coaching & paid hitting"].waitForExistence(timeout: 20), "the business screen")
        let rate = scrolledTo(app.textFields["Private lesson"], in: app)
        XCTAssertEqual(rate.value as? String, env("VAMO_RATE"), "the current private rate")
        let smallGroup = app.textFields["Group lesson, up to 4 players"]
        let lift = rate.frame.minY - 240
        if lift > 0 {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -lift)), withVelocity: .slow, thenHoldForDuration: 0.4)
        }
        for (i, price) in ["6800", "12345", "4275", "8899", "10050", "7720", "9590"].enumerated() {
            let field = i % 2 == 0 ? rate : smallGroup
            XCTAssertTrue(field.isHittable, "the \(i % 2 == 0 ? "private" : "small-group") rate on screen")
            field.tap()
            field.typeText(price)
            usleep(800_000)
            XCTAssertEqual(field.value as? String, price, "typing \(price) into a prefilled rate")
        }
        usleep(1_500_000)
        XCTAssertEqual(rate.value as? String, "9590", "the private rate keeps every digit")
        XCTAssertEqual(smallGroup.value as? String, "7720", "the small-group rate keeps every digit")
        scrolledTo(app.buttons["Save settings"], in: app).tap()
        let error = app.staticTexts["fieldError.ratePrivateCents"]
        XCTAssertTrue(error.waitForExistence(timeout: 10), "the message under the private rate")
        XCTAssertTrue(error.label.hasPrefix("That price looks too high"), "field error: \(error.label)")
    }

    @MainActor
    func test38b_FindRowsCarryTypeLinesAndStillOpen() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/find")
        let row = slowlyScrolledTo(app.buttons["session.row.\(env("VAMO_SESSION_ID"))"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 30), "the seeded session row in Find")
        let rowLabel = row.label
        let frozen = ["Private lesson · 1 player", "Paid hitting · 1 player", "Group lesson"]
        XCTAssertTrue(frozen.contains { rowLabel.contains($0) }, "this row's own label carries the frozen type line: \(rowLabel)")
        XCTAssertFalse(rowLabel.contains("weekly"), "no inferred recurrence")
        row.tap()
        let when = app.staticTexts["session.when"]
        XCTAssertTrue(when.waitForExistence(timeout: 20), "the tapped row opens its session page")
        let whenLabel = when.label
        let titles = app.staticTexts.allElementsBoundByIndex.map(\.label).filter { $0.count > 3 && $0 != whenLabel && rowLabel.contains($0) }
        XCTAssertFalse(titles.isEmpty, "the session page shows the title that was on the tapped row: \(rowLabel)")
    }

    @MainActor
    func test38a_SummaryCardOpensPayoutsAndLegacyEditorIsTheControl() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/money")
        let entry = app.buttons["money.howIGetPaid"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "the How I get paid row on Money")
        entry.tap()
        XCTAssertTrue(app.navigationBars["How I get paid"].waitForExistence(timeout: 15), "the summary")
        let card = app.buttons["getpaid.card"]
        XCTAssertTrue(card.waitForExistence(timeout: 20) || scrolledTo(card, in: app).exists, "the Card row")
        card.tap()
        let payouts = app.navigationBars.matching(NSPredicate(format: "identifier BEGINSWITH %@", "Card payments")).firstMatch
        XCTAssertTrue(payouts.waitForExistence(timeout: 15), "the Card row opens the payouts screen, not just a highlight")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["How I get paid"].waitForExistence(timeout: 15), "Back returns to the summary")
        let edit = scrolledTo(app.buttons["getpaid.edit"], in: app)
        edit.tap()
        XCTAssertTrue(app.navigationBars["How you get paid"].waitForExistence(timeout: 15), "Edit payment methods opens the existing editor")
        let editorCard = scrolledTo(app.buttons["Card payments"], in: app)
        XCTAssertTrue(editorCard.exists, "Card payments inside the editor")
        editorCard.tap()
        XCTAssertTrue(payouts.waitForExistence(timeout: 15), "Card payments in the editor opens payouts too")
        app.terminate()
        let control = launch(as: "sam@demo.vamoverse.app", open: "/settings/getting-paid")
        XCTAssertTrue(control.navigationBars["How you get paid"].waitForExistence(timeout: 30), "the legacy deep link opens the editor")
        let legacyCard = scrolledTo(control.buttons["Card payments"], in: control)
        XCTAssertTrue(legacyCard.exists, "Card payments in the legacy editor")
        legacyCard.tap()
        let legacyPayouts = control.navigationBars.matching(NSPredicate(format: "identifier BEGINSWITH %@", "Card payments")).firstMatch
        XCTAssertTrue(legacyPayouts.waitForExistence(timeout: 15), "the control opens payouts")
    }

    @MainActor
    func test39_CoachSetsUpVenmoAndZelle() {
        let app = launch(as: "sam@demo.vamoverse.app", open: "/settings/getting-paid")
        XCTAssertTrue(app.navigationBars["How you get paid"].waitForExistence(timeout: 20), "the link opens the existing How you get paid editor")
        XCTAssertFalse(app.segmentedControls["money.part"].exists, "no Money selector around the editor")
        let handle = app.textFields["Venmo username"]
        XCTAssertTrue(handle.waitForExistence(timeout: 10), "the Venmo username field")
        focus(handle, in: app)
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
        let saved = app.buttons["toast"]
        if saved.waitForExistence(timeout: 5) { XCTAssertEqual(saved.label, "QR code saved", "the QR saved toast") }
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
        let note = app.descendants(matching: .any)["booking.headline"]
        waitFor(note, named: "the claim in the headline", "label CONTAINS %@", "Waiting for ", timeout: 20)
        XCTAssertTrue(note.label.contains("you paid $35 by Venmo"), note.label)
        let bar = app.navigationBars.firstMatch
        let deadline = Date().addingTimeInterval(5)
        while note.frame.minY < bar.frame.maxY - 1 && Date() < deadline { usleep(250_000) }
        XCTAssertGreaterThanOrEqual(note.frame.minY, bar.frame.maxY - 1, "the headline scrolls into view below the top bar")
        XCTAssertFalse(app.staticTexts["howToPay.sentNote"].exists, "the claim shows once, in the headline")
        XCTAssertFalse(app.buttons["howToPay.sent"].exists, "no second I’ve sent it")
        app.terminate()
        let money = launch(as: "dave@demo.vamoverse.app", open: "/money")
        let heading = money.staticTexts["Waiting for Alex"]
        XCTAssertTrue(heading.waitForExistence(timeout: 30) || scrolledTo(heading, in: money).exists, "the bill under Waiting for Alex in You pay")
        let line = money.staticTexts.matching(identifier: "toPay.waiting").firstMatch
        XCTAssertTrue(line.exists && line.label.hasPrefix("Waiting for Alex to confirm your $35"), "the waiting line: \(line.exists ? line.label : "missing")")
    }

    @MainActor
    func test41_CoachSeesPaymentClaimOnRoster() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_OWED_SESSION_ID"))")
        let claim = app.staticTexts["roster.sentClaim"]
        XCTAssertTrue(claim.waitForExistence(timeout: 30) || scrolledTo(claim, in: app).exists, "the says they paid line")
        XCTAssertTrue(claim.label.hasPrefix("Says they sent $35 by Venmo · "), claim.label)
        let row = app.descendants(matching: .any)["roster.Leo Kim"]
        _ = scrolledTo(row, in: app)
        XCTAssertTrue(rowAction("Mark paid", in: row, app: app).exists, "Got it on the claim")
        XCTAssertFalse(app.buttons["notReceived"].exists, "no Not yet on the claim")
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
        XCTAssertFalse(mia.buttons["notReceived"].exists, "no Not yet on Mia's sign-up")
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
        let note = app.descendants(matching: .any)["booking.headline"]
        waitFor(note, named: "the claim in the headline", "label CONTAINS %@", "Waiting for ", timeout: 20)
        XCTAssertTrue(note.label.contains(" by Zelle"), note.label)
        XCTAssertFalse(app.staticTexts["howToPay.sentNote"].exists, "the claim shows once, in the headline")
    }

    @MainActor
    func test45_CoachSeesPaymentClaimOnMoney() {
        let amount = env("VAMO_CLAIM_AMOUNT")
        let app = launch(as: "alex@demo.vamoverse.app", open: "/money")
        let segment = app.otherElements["money.segment"]
        XCTAssertTrue(segment.waitForExistence(timeout: 30), "the Completed | Pending selector")
        let pendingSegment = segment.buttons["money.segment.pending"]
        if !pendingSegment.isSelected { pendingSegment.tap() }
        let claim = NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@ AND label CONTAINS %@ AND label CONTAINS %@",
                                " says they paid \(amount)", env("VAMO_CLAIM_PLAYER"), env("VAMO_CLAIM_METHOD"), "Pending plus \(amount)")
        let rows = app.cells.containing(claim)
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 30) || scrolledTo(rows.firstMatch, in: app).exists, "the seeded claim row on Pending")
        XCTAssertEqual(rows.count, 1, "the seeded claim is exactly one Pending row")
        let row = rows.firstMatch
        let gotIt = row.buttons.matching(identifier: "gotIt")
        XCTAssertEqual(gotIt.count, 1, "one Got it inside the claim row")
        _ = scrolledTo(gotIt.firstMatch, in: app)
        XCTAssertEqual(gotIt.firstMatch.label, "Got it")
        XCTAssertGreaterThanOrEqual(gotIt.firstMatch.frame.height, 44, "Got it is easy to tap")
        XCTAssertFalse(row.buttons["notReceived"].exists, "no Not yet on the claim row")
        XCTAssertFalse(row.buttons["Not yet"].exists, "no Not yet on the claim row")
        XCTAssertFalse(app.buttons["notReceived"].exists, "no Not yet anywhere on Money")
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
        XCTAssertTrue(app.buttons["Message players"].waitForExistence(timeout: 20), "the session screen")
        let search = scrolledTo(app.textFields["manage.addPlayer.search"], in: app)
        XCTAssertTrue(search.exists, "the add-a-student search")
        search.tap()
        let weekly = scrolledTo(app.switches["manage.addPlayer.weekly"], in: app)
        let weeklySwitch = weekly.switches.firstMatch.exists ? weekly.switches.firstMatch : weekly
        if (weeklySwitch.value as? String) != "1" { weeklySwitch.tap() }
        waitFor(weeklySwitch, named: "Every week", "value == %@", "1", timeout: 5)
        scrolledTo(app.buttons["manage.addPlayer.row.Leo Kim"], in: app).tap()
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
        XCTAssertTrue(app.navigationBars["Lessons"].waitForExistence(timeout: 10), "on the Lessons page")
        XCTAssertTrue(app.staticTexts["Past"].waitForExistence(timeout: 10) || scrolledTo(app.staticTexts["Past"], in: app).exists, "the stopped series is under Past")
    }

    @MainActor
    func test53_ParentSignsUpAnotherChild() {
        let app = launch(as: "ken@demo.vamoverse.app", open: "/r/\(env("VAMO_REGISTRATION_ID"))")
        let another = app.buttons["registration.another"]
        XCTAssertTrue(another.waitForExistence(timeout: 30) || scrolledTo(another, in: app).exists, "Sign up another child")
        another.tap()
        let who = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "signup.player.")).firstMatch
        XCTAssertTrue(who.waitForExistence(timeout: 20), "the same sign-up form opens")
        XCTAssertTrue(app.staticTexts[env("VAMO_EVENT_TITLE")].exists || app.navigationBars[env("VAMO_EVENT_TITLE")].exists, "for the same event")
        let picked = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND selected == true", "signup.player.")).count
        XCTAssertEqual(picked, 0, "nobody is selected")
        XCTAssertFalse(app.buttons["tab.find"].isSelected, "did not jump to Find")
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
        focus(group, in: app)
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

    @MainActor
    private func checkPicked(_ id: String, in app: XCUIApplication, named name: String) {
        let row = scrolledTo(app.buttons[id], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 15), name)
        XCTAssertTrue(row.isSelected, "\(name) is already ticked")
    }

    @MainActor
    func test58_ParentFromCampLinkSignsUpTwoKidsAndPaysOnce() {
        let run = env("VAMO_RUN")
        let mia = "Mia \(run)", leo = "Leo \(run)"
        var app = launch(fresh: true, open: "/e/\(env("VAMO_EVENT_ID"))")
        let signUpButton = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(signUpButton, in: app).waitForExistence(timeout: 30), "the camp page first, signed out")
        XCTAssertTrue(app.buttons["visitor.signIn"].exists, "a small Sign in at the top")
        XCTAssertFalse(app.otherElements["tab.bar"].exists, "no tabs for a visitor")
        signUpButton.tap()
        signUp(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        setUp(app, name: "Dana \(run)", kids: [(mia, "Orange ball"), (leo, "Orange ball")])
        checkPicked("signup.player.\(mia)", in: app, named: "\(mia) in the camp sign-up")
        checkPicked("signup.player.\(leo)", in: app, named: "\(leo) in the camp sign-up")
        for kid in [mia, leo] {
            let option = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "signup.option.\(kid).")).firstMatch
            if option.exists && !app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND selected == true", "signup.option.\(kid).")).firstMatch.exists {
                scrolledTo(option, in: app).tap()
            }
        }
        scrolledTo(app.buttons["pay.option.venmo"], in: app).tap()
        let total = app.staticTexts["quote.total"]
        XCTAssertTrue(total.waitForExistence(timeout: 15) || scrolledTo(total, in: app).exists, "one total for both kids")
        waitFor(total, named: "the total for both kids", "label == %@", env("VAMO_TOTAL"))
        scrolledTo(app.buttons["Yes, photos are fine"], in: app).tap()
        let agree = scrolledTo(app.switches["signup.agree"], in: app)
        if agree.exists {
            let agreeSwitch = agree.switches.firstMatch.exists ? agree.switches.firstMatch : agree
            if (agreeSwitch.value as? String) != "1" { agreeSwitch.tap() }
        }
        let submit = scrolledTo(app.buttons["signup.submit"], in: app)
        waitFor(submit, named: "the sign-up button", "isEnabled == true")
        submit.tap()
        let order = app.staticTexts["registration.order"]
        XCTAssertTrue(order.waitForExistence(timeout: 30) || scrolledTo(order, in: app).exists, "one payment for both kids")
        XCTAssertTrue(order.label.contains("Mia") && order.label.contains("Leo") && order.label.hasSuffix(env("VAMO_TOTAL")), order.label)
        XCTAssertFalse(order.label.lowercased().contains("order"), "no app words: \(order.label)")
        scrolledTo(app.buttons["howToPay.sent"], in: app).tap()
        let note = app.staticTexts["howToPay.sentNote"]
        XCTAssertTrue(note.waitForExistence(timeout: 20) || scrolledTo(note, in: app).exists, "one I’ve sent it for the total")
        app.terminate()

        app = launch(as: "alex@demo.vamoverse.app", open: "/money")
        let row = app.cells.containing(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@ AND label CONTAINS %@", "Dana \(run)", "Mia", "Leo")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 30) || scrolledTo(row, in: app).exists, "one says-they-paid row naming both kids on Money")
        rowAction("Mark paid", in: row, app: app).tap()
        let venmo = app.buttons["Venmo"].firstMatch
        XCTAssertTrue(venmo.waitForExistence(timeout: 5), "How did they pay?")
        venmo.tap()
        XCTAssertTrue(app.buttons["toast"].waitForExistence(timeout: 15), "the coach confirmed both in one step")
    }

    @MainActor
    func test59_VisitorBooksFromCoachLinkAfterSignUp() {
        let app = launch(fresh: true, open: "/p/\(env("VAMO_SLUG"))")
        let row = slowlyScrolledTo(app.buttons["session.row.\(env("VAMO_SESSION_ID"))"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 30), "the coach page first, with open times")
        XCTAssertFalse(app.otherElements["tab.bar"].exists, "no tabs for a visitor")
        row.tap()
        let book = app.buttons["book.submit"]
        XCTAssertTrue(scrolledTo(book, in: app).waitForExistence(timeout: 20), "Book on the lesson page")
        XCTAssertTrue(app.staticTexts["book.signedOutNote"].exists || scrolledTo(app.staticTexts["book.signedOutNote"], in: app).exists, "the you’ll make an account next note")
        let whenText = app.staticTexts["session.when"]
        XCTAssertTrue(whenText.waitForExistence(timeout: 10), "the lesson time")
        let when = whenText.label
        book.tap()
        signUp(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        setUp(app, name: "Emma \(env("VAMO_RUN"))", ntrp: "3.5")
        XCTAssertTrue(scrolledTo(app.buttons["book.submit"], in: app).waitForExistence(timeout: 30), "back on the same lesson")
        XCTAssertEqual(app.staticTexts["session.when"].label, when, "the same time is still picked")
        bookAndFinish(app)
    }

    @MainActor
    func test60_TextMeACodeAfterFixingTheNumber() {
        let app = launch(fresh: true)
        enterPhone(app, env("VAMO_WRONG_PHONE"))
        let change = app.buttons["signin.changeNumber"]
        XCTAssertTrue(change.waitForExistence(timeout: 15), "Change number on the code step")
        change.tap()
        let field = app.textFields["signin.phone"]
        XCTAssertTrue(field.waitForExistence(timeout: 10), "back to the number")
        focus(field, in: app)
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        field.typeText(env("VAMO_PHONE"))
        app.buttons["signin.continue"].tap()
        let textCode = app.buttons["signin.textCode"]
        XCTAssertTrue(textCode.waitForExistence(timeout: 15), "Text me a code instead")
        textCode.tap()
        enterCode(app)
        XCTAssertTrue(app.otherElements["tab.bar"].waitForExistence(timeout: 20), "signed in with a code")
    }

    @MainActor
    func test61_NewCoachSeesTheChecklist() {
        let app = launch(fresh: true)
        signUp(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        setUp(app, name: "Rio \(env("VAMO_RUN"))", coach: true)
        let save = app.buttons["Save settings"]
        XCTAssertTrue(scrolledTo(save, in: app).waitForExistence(timeout: 30), "the business page")
        save.tap()
        XCTAssertTrue(app.buttons["setup.option.Card"].waitForExistence(timeout: 20), "the checklist on Calendar right after the business page")
        for method in ["Card", "Venmo", "Zelle", "Cash"] {
            XCTAssertTrue(app.buttons["setup.option.\(method)"].exists, "\(method) is named and tappable")
        }
        XCTAssertTrue(app.buttons["setup.action.firstLesson"].exists, "add your first lesson time")
        XCTAssertTrue(app.buttons["setup.share"].exists, "a real Share button")
        XCTAssertTrue(app.buttons["tab.calendar"].isSelected, "on Calendar")
        app.buttons["setup.option.Card"].tap()
        XCTAssertTrue(app.navigationBars["Card payments"].waitForExistence(timeout: 15), "Card opens card setup")
        app.navigationBars.buttons["BackButton"].firstMatch.tap()
        XCTAssertTrue(app.buttons["setup.option.Venmo"].waitForExistence(timeout: 15), "back on the checklist")
        app.buttons["setup.option.Venmo"].tap()
        XCTAssertTrue(app.navigationBars["How you get paid"].waitForExistence(timeout: 15), "Venmo opens the existing How you get paid editor")
        app.navigationBars.buttons["BackButton"].firstMatch.tap()
        XCTAssertTrue(app.buttons["setup.close"].waitForExistence(timeout: 15), "back on the checklist")
        app.buttons["setup.close"].tap()
        XCTAssertTrue(app.buttons["setup.close"].waitForNonExistence(timeout: 5), "closed with ✕")
    }

    @MainActor
    func test62_ParentBooksTwoKidsIntoOneGroupLesson() {
        let app = launch(as: "dave@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let book = app.buttons["book.submit"]
        XCTAssertTrue(book.waitForExistence(timeout: 30), "the book panel")
        XCTAssertEqual(book.label, "Pick who’s playing", "nobody is ticked for a family")
        for kid in ["Mia Kim", "Leo Kim"] {
            let row = scrolledTo(app.buttons["book.player.\(kid)"], in: app)
            XCTAssertTrue(row.waitForExistence(timeout: 30), "\(kid) in who’s playing")
            if !row.isSelected { row.tap() }
        }
        let others = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND NOT identifier IN %@ AND selected == true",
                                                      "book.player.", ["book.player.Mia Kim", "book.player.Leo Kim"]))
        while others.firstMatch.exists { others.firstMatch.tap() }
        let venmo = scrolledTo(app.buttons["pay.option.venmo"], in: app)
        if venmo.exists { venmo.tap() }
        let total = app.staticTexts["quote.total"]
        XCTAssertTrue(total.waitForExistence(timeout: 15) || scrolledTo(total, in: app).exists, "one total for both kids")
        waitFor(total, named: "the total for both kids", "label == %@", env("VAMO_TOTAL"))
        XCTAssertTrue(app.staticTexts["Total"].exists, "the total row says Total")
        scrolledTo(app.buttons["book.submit"], in: app).tap()
        let order = app.staticTexts["booking.order"]
        XCTAssertTrue(order.waitForExistence(timeout: 30) || scrolledTo(order, in: app).exists, "one payment for both kids")
        XCTAssertTrue(order.label.contains("Mia") && order.label.contains("Leo") && order.label.hasSuffix(env("VAMO_TOTAL")), order.label)
        scrolledTo(app.buttons["howToPay.sent"], in: app).tap()
        let note = app.descendants(matching: .any)["booking.headline"]
        waitFor(note, named: "one I’ve sent it for the total, in the headline", "label CONTAINS %@", "Waiting for ", timeout: 20)
    }

    @MainActor
    func test63_VisitorSignsInAndKeepsTheTime() {
        let app = launch(fresh: true, open: "/p/\(env("VAMO_SLUG"))")
        let row = slowlyScrolledTo(app.buttons["session.row.\(env("VAMO_SESSION_ID"))"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 30), "the coach page first")
        row.tap()
        let book = app.buttons["book.submit"]
        XCTAssertTrue(scrolledTo(book, in: app).waitForExistence(timeout: 20), "Book on the lesson page")
        let whenText = app.staticTexts["session.when"]
        XCTAssertTrue(whenText.waitForExistence(timeout: 10), "the lesson time")
        let when = whenText.label
        book.tap()
        signIn(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        XCTAssertTrue(scrolledTo(app.buttons["book.submit"], in: app).waitForExistence(timeout: 30), "back on the same lesson")
        XCTAssertEqual(app.staticTexts["session.when"].label, when, "the same time is still picked")
        bookAndFinish(app)
    }

    @MainActor
    func test64_CoachFromLinkReturnsAfterBusiness() {
        let kid = "Zoe \(env("VAMO_RUN"))"
        let app = launch(fresh: true, open: "/e/\(env("VAMO_EVENT_ID"))")
        let signUpButton = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(signUpButton, in: app).waitForExistence(timeout: 30), "the camp page, signed out")
        signUpButton.tap()
        signUp(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        setUp(app, name: "Rae \(env("VAMO_RUN"))", kids: [(kid, "Orange ball")], coach: true)
        let save = app.buttons["Save settings"]
        XCTAssertTrue(scrolledTo(save, in: app).waitForExistence(timeout: 30), "the Business page first")
        save.tap()
        checkPicked("signup.player.\(kid)", in: app, named: "\(kid) back on the camp sign-up")
        let close = app.buttons["setup.close"]
        XCTAssertFalse(close.exists && close.isHittable, "no checklist on top of the link")
        XCTAssertTrue(app.buttons["signup.player.\(kid)"].isHittable, "the camp sign-up is what's on screen")
    }

    private func devCount(phone: String, seconds: Int) -> Int {
        var request = URLRequest(url: URL(string: baseURL)!.appending(path: "api/dev/requests"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let key = ProcessInfo.processInfo.environment["VAMO_DEV_KEY"] { request.setValue(key, forHTTPHeaderField: "x-vamo-dev-key") }
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["phone": phone, "seconds": seconds] as [String: Any])
        let done = expectation(description: "request count")
        var count = -1
        URLSession.shared.dataTask(with: request) { data, _, _ in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let body = (json?["data"] as? [String: Any]) ?? json
            count = (body?["count"] as? Int) ?? -1
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        XCTAssertGreaterThanOrEqual(count, 0, "the request count answered")
        return max(count, 0)
    }

    private func devPost(_ path: String, _ body: [String: String]) {
        var request = URLRequest(url: URL(string: baseURL)!.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let key = ProcessInfo.processInfo.environment["VAMO_DEV_KEY"] { request.setValue(key, forHTTPHeaderField: "x-vamo-dev-key") }
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let done = expectation(description: path)
        var status = 0
        URLSession.shared.dataTask(with: request) { _, response, _ in
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        XCTAssertEqual(status, 200, "\(path) answered")
    }

    @MainActor
    func test65_SetupRequiredGoesToSetupAndBack() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/s/\(env("VAMO_SESSION_ID"))")
        let book = app.buttons["book.submit"]
        XCTAssertTrue(book.waitForExistence(timeout: 30), "the lesson")
        let when = app.staticTexts["session.when"].label
        devPost("api/dev/next", ["email": "maya@demo.vamoverse.app", "next": "setup"])
        payByCard(app)
        scrolledTo(book, in: app)
        waitFor(book, named: "the book button", "isEnabled == true")
        book.tap()
        setUp(app, name: "Maya Chen", ntrp: "3.5")
        XCTAssertTrue(app.buttons["book.submit"].waitForExistence(timeout: 30), "back on the same lesson after setup")
        XCTAssertEqual(app.staticTexts["session.when"].label, when, "the same time")
    }

    @MainActor
    func test66_ShortTokenIsRefreshed() {
        let app = launch(as: "ken@demo.vamoverse.app", tokenSeconds: 70)
        XCTAssertTrue(app.otherElements["tab.bar"].waitForExistence(timeout: 30), "signed in")
        sleep(15)
        app.buttons["tab.find"].tap()
        waitFor(app.buttons["tab.find"], named: "Find", "selected == true")
        sleep(3)
        XCTAssertFalse(app.textFields["signin.phone"].exists, "not signed out")
        sleep(60)
        app.buttons["tab.chat"].tap()
        waitFor(app.buttons["tab.chat"], named: "Chat", "selected == true")
        sleep(3)
        XCTAssertTrue(app.otherElements["tab.bar"].exists, "still signed in after the first token expired")
        XCTAssertFalse(app.textFields["signin.phone"].exists, "not signed out")
        XCTAssertFalse(app.staticTexts["Can’t reach Vamoverse"].exists, "no error")
    }

    @MainActor
    func test67_StaleTokenGoesToSignInThenTheLink() {
        let app = launch(open: "/messages", seedToken: "usr_stale.1.sig", firstLaunch: false)
        XCTAssertTrue(app.textFields["signin.phone"].waitForExistence(timeout: 30), "sign-in, not a dead end")
        XCTAssertTrue(app.staticTexts["signin.notice"].exists, "told they were signed out")
        signIn(app, phone: env("VAMO_PHONE"), password: env("VAMO_PASSWORD"))
        waitFor(app.buttons["tab.chat"], named: "the link opened after sign-in", "selected == true", timeout: 30)
    }

    @MainActor
    func test68_ReinstallStartsAtSignIn() {
        let app = launch(open: "/messages", seedToken: "usr_stale.1.sig", firstLaunch: true)
        XCTAssertTrue(app.textFields["signin.phone"].waitForExistence(timeout: 30), "straight to sign-in after a reinstall")
        XCTAssertFalse(app.staticTexts["signin.notice"].exists, "the old token was dropped before any call")
        XCTAssertFalse(app.buttons["unavailable.signIn"].exists, "no error screen")
    }

    @MainActor
    func test69_LessonDaysStayInTheCoachsZone() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/offerings/new?kind=group&date=\(env("VAMO_DATE"))&time=\(env("VAMO_TIME"))",
                         deviceTimeZone: "Pacific/Kiritimati")
        waitForNewSessionForm(app)
        scrolledTo(app.buttons["Publish"], in: app).tap()
        let alert = app.alerts.firstMatch
        if alert.waitForExistence(timeout: 8) {
            let choice = alert.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "Keep", "Skip")).firstMatch
            (choice.exists ? choice : alert.buttons.element(boundBy: 0)).tap()
        }
        let manage = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cancel this ")).firstMatch
        XCTAssertTrue(manage.waitForExistence(timeout: 20) || scrolledTo(manage, in: app).exists, "the lesson saved and open to manage")
    }

    @MainActor
    func test70_ParentAddsChildFromCampAndComesBack() {
        let kid = "Ava \(env("VAMO_RUN"))"
        let app = launch(as: "dave@demo.vamoverse.app", open: "/e/\(env("VAMO_EVENT_ID"))")
        let register = app.buttons["event.signup"]
        XCTAssertTrue(scrolledTo(register, in: app).waitForExistence(timeout: 30), "Register on the camp")
        register.tap()
        let addChild = app.buttons["signup.addChild"]
        XCTAssertTrue(addChild.waitForExistence(timeout: 15), "Add them in Family on the sign-up")
        addChild.tap()
        let name = app.textFields["Junior’s name"]
        XCTAssertTrue(scrolledTo(name, in: app).waitForExistence(timeout: 20), "the add-a-junior form")
        focus(name, in: app)
        name.typeText(kid)
        scrolledTo(app.buttons["level.tier"], in: app).tap()
        let tier = app.buttons["Orange ball"]
        XCTAssertTrue(tier.waitForExistence(timeout: 5), "the Orange ball level")
        tier.tap()
        turnOn(app.switches["family.consent"], in: app, named: "guardian consent")
        scrolledTo(app.buttons["Add junior"], in: app).tap()
        checkPicked("signup.player.\(kid)", in: app, named: "\(kid) back on the camp sign-up")
    }

    @MainActor
    func test71_CoachClearsToDoOnTheCalendar() {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/calendar")
        let today = app.buttons["Today & tomorrow"]
        XCTAssertTrue(today.waitForExistence(timeout: 30), "the calendar")
        today.tap()
        let gotIt = app.buttons["todo.claim.yes"].firstMatch
        XCTAssertTrue(scrolledTo(gotIt, in: app).waitForExistence(timeout: 20), "Got it on a payment someone says they sent")
        XCTAssertFalse(app.buttons["todo.claim.no"].exists, "no Not yet on the claim")
        let turnDown = app.buttons["todo.join_request.decline"].firstMatch
        XCTAssertTrue(scrolledTo(turnDown, in: app).waitForExistence(timeout: 20), "Turn down on the join request in To do")
        turnDown.tap()
        let confirm = app.descendants(matching: .any)["todo.confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10), "the confirm sentence in the card")
        XCTAssertTrue(confirm.label.hasPrefix("Turn down "), "confirm: \(confirm.label)")
        XCTAssertTrue(app.buttons["todo.confirm.yes"].exists, "the confirm button")
        app.buttons["todo.confirm.back"].tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 10), "Back closes the confirm")
        let letIn = app.buttons["todo.join_request.approve"].firstMatch
        XCTAssertTrue(scrolledTo(letIn, in: app).waitForExistence(timeout: 30), "Let in on the join request in To do")
        let request = app.buttons["todo.join_request"].firstMatch.label
        letIn.tap()
        let gone = app.buttons.matching(identifier: "todo.join_request").matching(NSPredicate(format: "label == %@", request)).firstMatch
        XCTAssertTrue(gone.waitForNonExistence(timeout: 20), "the request leaves To do once let in")
        app.buttons["By week"].tap()
        XCTAssertTrue(app.buttons["todo.attendance"].firstMatch.waitForExistence(timeout: 20) || app.buttons["todo.waiting"].firstMatch.exists, "To do on the week view too")
        app.buttons["Today & tomorrow"].tap()
    }

    @MainActor
    func test72_WrongPasswordThenChangeItFromMe() {
        let app = launch(fresh: true)
        signIn(app, phone: env("VAMO_PHONE"), password: "not-the-password-1")
        let field = app.secureTextFields["signin.password"]
        let error = app.staticTexts["signin.error"]
        XCTAssertTrue(error.waitForExistence(timeout: 30), "the wrong-password message")
        XCTAssertGreaterThanOrEqual(error.frame.minY, field.frame.maxY, "the message sits under the password field")
        focus(field, in: app)
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        XCTAssertTrue(error.waitForNonExistence(timeout: 10), "the message clears while retyping")
        field.typeText(env("VAMO_PASSWORD"))
        app.buttons["signin.submit"].tap()
        let me = app.buttons["tab.me"]
        XCTAssertTrue(me.waitForExistence(timeout: 30), "signed in")
        me.tap()
        XCTAssertTrue(app.navigationBars["Me"].waitForExistence(timeout: 20), "the Me page")
        openSettings(app)
        let profileRow = scrolledTo(app.buttons["settings.profile"], in: app)
        XCTAssertTrue(profileRow.waitForExistence(timeout: 15), "Profile in Settings")
        profileRow.tap()
        let emailField = scrolledTo(app.textFields["profile.email"], in: app)
        XCTAssertTrue(emailField.waitForExistence(timeout: 20), "the optional email on Profile")
        XCTAssertTrue(app.descendants(matching: .any)["account.phone"].exists, "the mobile number on Profile")
        XCTAssertFalse(app.buttons["account.saveEmail"].exists, "no Save control for the email")
        focus(emailField, in: app)
        emailField.typeText(env("VAMO_EMAIL"))
        emailField.typeText("\n")
        XCTAssertTrue(app.staticTexts["profile.email.saved"].waitForExistence(timeout: 15), "email saved on blur")
        emailField.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
        emailField.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: env("VAMO_EMAIL").count + 2))
        XCTAssertTrue(((emailField.value as? String) ?? "").isEmpty || (emailField.value as? String) == emailField.placeholderValue, "the email field is empty: \(emailField.value ?? "")")
        emailField.typeText("\n")
        XCTAssertTrue(app.staticTexts["profile.email.saved"].waitForExistence(timeout: 15), "email removed on blur")
        if app.keyboards.firstMatch.exists { dismissKeyboard(app) }
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Back returns to Settings")
        let passwordRow = scrolledTo(app.buttons["me.password"], in: app)
        XCTAssertTrue(passwordRow.waitForExistence(timeout: 20), "Password in the Settings Account section")
        passwordRow.tap()
        let current = app.secureTextFields["password.current"]
        XCTAssertTrue(current.waitForExistence(timeout: 15), "the change-password form")
        focus(current, in: app)
        current.typeText("not-my-password-9")
        let new = app.secureTextFields["password.new"]
        focus(new, in: app)
        new.typeText(env("VAMO_NEW_PASSWORD"))
        let confirm = app.secureTextFields["password.confirm"]
        focus(confirm, in: app)
        confirm.typeText(env("VAMO_NEW_PASSWORD"))
        app.buttons["password.save"].tap()
        let wrong = app.staticTexts["password.error"]
        XCTAssertTrue(wrong.waitForExistence(timeout: 20), "the wrong current password message")
        XCTAssertGreaterThanOrEqual(wrong.frame.minY, current.frame.maxY, "under Current password")
        XCTAssertLessThanOrEqual(wrong.frame.maxY, new.frame.minY + 1, "above New password")
        current.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        current.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        XCTAssertTrue(wrong.waitForNonExistence(timeout: 10), "the message clears while retyping")
        current.typeText(env("VAMO_PASSWORD"))
        app.buttons["password.save"].tap()
        let message = toastText(app)
        XCTAssertEqual(message, "Password changed")
    }

    @MainActor
    func test72a_ProfileHasTheOrderedFieldsAndThePasswordPageOpensFromSettingsAccountAndBackReturnsToSettings() {
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        openProfile(app)
        let order = ["photo.mine", "profile.name", "profile.username", "profile.city", "profile.rating", "account.phone", "profile.email"]
        var last: CGFloat = -1
        for id in order {
            let element = scrolledTo(app.descendants(matching: .any)[id], in: app)
            XCTAssertTrue(element.exists, "\(id) on Profile")
            XCTAssertGreaterThan(element.frame.minY, last, "\(id) follows the previous Profile row")
            last = element.frame.minY
        }
        XCTAssertFalse(app.buttons["account.saveEmail"].exists || app.buttons["name.save"].exists, "no Save controls on Profile")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Back from Profile returns to Settings")
        scrolledTo(app.buttons["me.password"], in: app).tap()
        XCTAssertTrue(app.secureTextFields["password.new"].waitForExistence(timeout: 15), "the existing guarded password form")
        XCTAssertFalse(app.buttons["password.save"].isEnabled, "nothing is saved until the explicit button is enabled by input")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Back returns to Settings")
        XCTAssertTrue(app.buttons["me.password"].waitForExistence(timeout: 10), "the same Settings")
    }

    @MainActor
    func test73_ParentSeesEachBillOnceInToDo() {
        let app = launch(as: "dave@demo.vamoverse.app")
        XCTAssertTrue(app.buttons["tab.calendar"].waitForExistence(timeout: 30), "the parent's tabs")
        let day = app.buttons["calendar.view.day"]
        XCTAssertTrue(day.waitForExistence(timeout: 30), "the Day view")
        day.tap()
        let card = app.buttons["todo.pay"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 30), "a To do pay card on Home")
        XCTAssertTrue(card.label.hasPrefix("Pay "), "pay card: \(card.label)")
        XCTAssertFalse(app.buttons["home.toPay"].exists, "no second to-pay list on Home")
        XCTAssertLessThanOrEqual(app.staticTexts.matching(NSPredicate(format: "label ==[c] %@ OR label ==[c] %@", "Camps and tournaments", "Camps & tournaments")).count, 1, "one Camps and tournaments heading")
        let pay = app.buttons["todo.pay.pay"].firstMatch
        XCTAssertTrue(scrolledTo(pay, in: app).exists, "Pay on the card")
        pay.tap()
        XCTAssertTrue(app.navigationBars.buttons["BackButton"].firstMatch.waitForExistence(timeout: 20) || app.buttons["sheet.done"].waitForExistence(timeout: 5), "Pay opens the bill")
    }

    @MainActor
    private func openMe(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let tab = app.buttons["tab.me"]
        XCTAssertTrue(tab.waitForExistence(timeout: 30), "the Me tab", file: file, line: line)
        tab.tap()
        XCTAssertTrue(app.buttons["me.name"].waitForExistence(timeout: 20), "the name at the top of Me", file: file, line: line)
    }

    @MainActor
    private func openSettings(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let row = scrolledTo(app.buttons["me.settings"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the Settings row in Me", file: file, line: line)
        row.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "the Settings page", file: file, line: line)
    }

    @MainActor
    private func openProfile(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        openSettings(app, file: file, line: line)
        let row = scrolledTo(app.buttons["settings.profile"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the Profile row in Settings", file: file, line: line)
        row.tap()
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 15), "the Profile page", file: file, line: line)
    }

    @MainActor
    private func pickNewestPhoto(_ app: XCUIApplication) {
        let picker = app.navigationBars["Photos"]
        XCTAssertTrue(picker.waitForExistence(timeout: 15), "the Photos picker")
        let newest = app.images.matching(identifier: "PXGGridLayout-Info").firstMatch
        XCTAssertTrue(newest.waitForExistence(timeout: 10), "a photo in the picker")
        for _ in 0..<5 where picker.exists {
            if newest.isHittable { newest.tap() }
            _ = picker.waitForNonExistence(timeout: 3)
        }
        XCTAssertFalse(picker.exists, "the picker closes after choosing")
    }

    @MainActor
    func test74_PlayerEditsNameUsernameAndWhoCanFindMe() {
        let run = env("VAMO_RUN")
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        let name = app.buttons["me.name"]
        XCTAssertTrue(name.label.contains("Maya Chen") && name.label.contains("@mayachen"), "name and @username: \(name.label)")
        openSettings(app)
        let profileRow = app.buttons["settings.profile"]
        let notifications = app.buttons["me.notifications"]
        let privacyRow = app.buttons["me.privacy"]
        let sync = app.buttons["me.calendarSync"]
        XCTAssertTrue(profileRow.exists || scrolledTo(profileRow, in: app).exists, "Profile in Settings")
        XCTAssertTrue(notifications.exists || scrolledTo(notifications, in: app).exists, "Notifications in Settings")
        XCTAssertTrue(privacyRow.exists || scrolledTo(privacyRow, in: app).exists, "Privacy in Settings")
        XCTAssertTrue(sync.exists || scrolledTo(sync, in: app).exists, "Calendar sync in Settings")
        XCTAssertFalse(app.buttons["me.findVisibility"].exists, "Who can find me lives on the Privacy page, not on the Settings list")
        XCTAssertLessThan(profileRow.frame.minY, notifications.frame.minY, "Profile comes before Notifications")
        XCTAssertLessThan(notifications.frame.minY, privacyRow.frame.minY, "Notifications comes before Privacy")
        XCTAssertLessThan(privacyRow.frame.minY, sync.frame.minY, "Privacy (Account) comes before Calendar sync (General)")
        privacyRow.tap()
        XCTAssertTrue(app.navigationBars["Privacy"].waitForExistence(timeout: 15), "the Privacy page")
        let find = scrolledTo(app.buttons["me.findVisibility"], in: app)
        XCTAssertTrue(find.exists, "Who can find me on the Privacy page")
        XCTAssertEqual(find.value as? String, "Everyone", "the server's value")
        find.tap()
        let none = app.buttons["No one"].exists ? app.buttons["No one"] : app.cells.containing(.staticText, identifier: "No one").firstMatch
        XCTAssertTrue(none.waitForExistence(timeout: 10), "the three choices")
        XCTAssertTrue(app.buttons["Connections"].exists || app.staticTexts["Connections"].exists, "Connections")
        none.tap()
        waitFor(app.buttons["toast"], named: "the saved message", "label BEGINSWITH %@", "No one can find you")
        waitFor(scrolledTo(app.buttons["me.findVisibility"], in: app), named: "Who can find me", "value == %@", "No one")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 15), "Back from Privacy returns to Settings")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["me.name"].waitForExistence(timeout: 15), "back on Me")

        let top = app.buttons["me.name"]
        if !top.isHittable { app.swipeDown(); app.swipeDown() }
        top.tap()
        let edit = app.buttons["mypage.edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 15), "the header opens My page")
        XCTAssertTrue(app.buttons["mypage.startCoaching"].waitForExistence(timeout: 15), "an adult with no children is offered Start coaching")
        edit.tap()
        let nameField = app.textFields["profile.name"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 15), "Edit opens Profile")
        let handle = app.textFields["profile.username"]
        XCTAssertTrue(handle.waitForExistence(timeout: 10), "the username field")
        XCTAssertFalse(app.buttons["name.save"].exists, "no Save control on Profile")
        replace(handle, with: "alexrivera")
        handle.typeText("\n")
        let taken = app.staticTexts["profile.username.error"]
        XCTAssertTrue(taken.waitForExistence(timeout: 15), "the error under the username")
        XCTAssertEqual(taken.label, "@alexrivera is taken. Try another.")
        replace(handle, with: "maya_\(run)")
        handle.typeText("\n")
        XCTAssertTrue(app.staticTexts["profile.username.saved"].waitForExistence(timeout: 15), "the username saves on Done")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(edit.waitForExistence(timeout: 15), "Back returns to My page")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        waitFor(app.buttons["me.name"], named: "the new username", "label CONTAINS %@", "@maya_\(run)")
    }

    @MainActor
    func test74a_PlayerSettingsFollowTheTour() {
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        XCTAssertFalse(app.buttons["me.notifications"].exists, "Notifications moved into Settings")
        XCTAssertFalse(app.buttons["settings.signOut"].exists, "Sign out moved into Settings")
        openSettings(app)
        XCTAssertTrue(app.buttons["me.help"].waitForExistence(timeout: 15) || scrolledTo(app.buttons["me.help"], in: app).exists, "Settings is open")
        XCTAssertFalse(app.buttons["me.start"].exists, "the legacy Start coaching row is gone from Settings; My page carries the CTA")
        XCTAssertFalse(app.buttons["me.addChild"].exists, "Add child is not a Settings row")
        XCTAssertFalse(app.buttons["me.account"].exists, "no Account or Password & security row on the Settings index")
        for title in ["Account", "General", "Help"] {
            XCTAssertTrue(app.staticTexts[title].exists || scrolledTo(app.staticTexts[title], in: app).exists, "\(title) section")
        }
        for id in ["settings.profile", "me.notifications", "me.privacy", "me.calendarSync", "me.help", "me.legal"] {
            XCTAssertTrue(scrolledTo(app.buttons[id], in: app).exists, "\(id) in Settings")
        }
        XCTAssertFalse(app.buttons["me.findVisibility"].exists, "the Privacy controls moved onto the Privacy page")
        XCTAssertLessThan(app.buttons["settings.profile"].frame.minY, app.buttons["me.notifications"].frame.minY, "Profile before Notifications")
        XCTAssertLessThan(app.buttons["me.notifications"].frame.minY, app.buttons["me.privacy"].frame.minY, "Notifications before Privacy")
        let signOut = scrolledTo(app.buttons["settings.signOut"], in: app)
        let delete = scrolledTo(app.buttons["me.delete"], in: app)
        XCTAssertLessThan(signOut.frame.minY, delete.frame.minY, "Sign out then Delete account at the bottom")
        scrolledTo(app.buttons["me.help"], in: app).tap()
        XCTAssertTrue(app.navigationBars["Help & support"].waitForExistence(timeout: 15), "Help & support")
        XCTAssertTrue(app.staticTexts["Find lessons on Calendar. Open a lesson for changes and cancellations."].exists, "the Help center text")
        XCTAssertFalse(app.buttons["Contact us"].exists, "no Contact us until its route is approved")
    }

    @MainActor
    func test75_CoachMeHasStudentsAndPublicPageEdit() {
        let app = launch(as: "alex@demo.vamoverse.app")
        openMe(app)
        XCTAssertTrue(app.buttons["me.name"].label.contains("@alexrivera"), "the coach's @username")
        XCTAssertTrue(scrolledTo(app.buttons["me.lessons"], in: app).exists, "lessons in Me")
        for gone in ["me.publicPage", "me.packages", "me.prices", "me.cancelRules"] { XCTAssertFalse(app.buttons[gone].exists, "\(gone) is not on the Me root") }
        for gone in ["me.bio", "me.places", "me.certifications", "me.offer"] { XCTAssertFalse(app.buttons[gone].exists, "\(gone) moved out of Me") }
        let students = scrolledTo(app.buttons["me.students"], in: app)
        XCTAssertTrue(students.label.hasPrefix("Students · "), "Students · N: \(students.label)")
        students.tap()
        XCTAssertTrue(app.navigationBars["Students"].waitForExistence(timeout: 15), "the Students page")
        XCTAssertTrue(app.buttons["student.Maya Chen"].waitForExistence(timeout: 15), "students in one list")
        XCTAssertFalse(app.staticTexts["Current"].exists || app.staticTexts["Past"].exists, "no Current or Past sections")
        XCTAssertFalse(app.buttons["crew.import.save"].exists || app.staticTexts["Not joined yet"].exists, "invites live on the Invite page")
        let search = app.textFields["students.search"]
        XCTAssertTrue(search.waitForExistence(timeout: 5), "Search is visible on entry")
        search.tap()
        search.typeText("@mayachen")
        XCTAssertTrue(app.buttons["student.Maya Chen"].waitForExistence(timeout: 15), "found by @username")
        XCTAssertFalse(app.buttons["student.Leo Kim"].exists, "only the match")
        app.buttons["student.Maya Chen"].tap()
        XCTAssertTrue(app.navigationBars.buttons["BackButton"].firstMatch.waitForExistence(timeout: 15), "her page")

        app.buttons["tab.me"].tap()
        app.buttons["tab.me"].tap()
        let page = scrolledTo(app.buttons["me.name"], in: app)
        XCTAssertTrue(page.exists, "the header opens the public page")
        page.tap()
        let edit = app.buttons["public.edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 20), "Edit on the public page")
        edit.tap()
        XCTAssertTrue(app.navigationBars["Edit page"].waitForExistence(timeout: 15), "the page editor")
        XCTAssertTrue(app.descendants(matching: .any)["public.bio"].waitForExistence(timeout: 10), "Bio")
        XCTAssertTrue(scrolledTo(app.staticTexts["Your courts"], in: app).exists, "where you teach")
        XCTAssertTrue(scrolledTo(app.buttons["certification.save"], in: app).exists, "certifications")
    }

    @MainActor
    func test76_HitterMeHasPaidHittingAndPlayers() {
        let app = launch(as: "sam@demo.vamoverse.app")
        openMe(app)
        let hitting = scrolledTo(app.buttons["me.hitting"], in: app)
        XCTAssertTrue(hitting.exists && hitting.label.hasPrefix("Paid hitting"), "Paid hitting in Me")
        XCTAssertFalse(app.buttons["me.lessons"].exists, "no Lessons row for a hitter who doesn’t coach")
        let players = scrolledTo(app.buttons["me.students"], in: app)
        XCTAssertTrue(players.label.hasPrefix("Players · "), "Players · N: \(players.label)")
        hitting.tap()
        XCTAssertTrue(app.navigationBars["Paid hitting"].waitForExistence(timeout: 15), "the Paid hitting page")
        XCTAssertTrue(app.staticTexts["Current"].waitForExistence(timeout: 15), "current paid hitting")
        XCTAssertTrue(scrolledTo(app.buttons["offerings.add"], in: app).label.contains("Add paid hitting"), "Add paid hitting")
        XCTAssertFalse(app.buttons.matching(identifier: "lessons.event").firstMatch.exists, "no camps in Paid hitting")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        scrolledTo(app.buttons["me.students"], in: app).tap()
        XCTAssertTrue(app.navigationBars["Players"].waitForExistence(timeout: 15), "the Players page")
    }

    @MainActor
    func test77_PlayerSetsAPhoto() {
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        XCTAssertFalse(app.buttons["photo.mine"].exists, "no photo control on the Me portrait")
        openProfile(app)
        let photo = app.buttons["photo.mine"]
        XCTAssertTrue(photo.waitForExistence(timeout: 10), "your photo in Profile")
        photo.tap()
        let library = app.buttons["Choose from library"]
        XCTAssertTrue(library.waitForExistence(timeout: 5), "Choose from library is offered directly")
        XCTAssertTrue(app.buttons["Take photo"].exists || app.buttons["Camera unavailable"].exists, "Camera is offered beside it")
        XCTAssertFalse(app.staticTexts["Your photo"].exists, "no Your photo title")
        XCTAssertFalse(app.buttons["Remove photo"].exists, "nothing to remove yet")
        library.tap()
        pickNewestPhoto(app)
        waitFor(app.buttons["toast"], named: "the saved message", "label == %@", "Photo saved.", timeout: 30)
    }

    @MainActor
    func test78_PlayerRemovesTheirPhoto() {
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        openProfile(app)
        let photo = app.buttons["photo.mine"]
        XCTAssertTrue(photo.waitForExistence(timeout: 10), "your photo in Profile")
        photo.tap()
        let remove = app.buttons["Remove photo"]
        XCTAssertTrue(remove.waitForExistence(timeout: 5), "Remove photo")
        XCTAssertTrue(app.buttons["Choose from library"].exists, "Choose from library")
        remove.tap()
        let confirm = app.alerts.firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "asks first")
        XCTAssertEqual(confirm.label, "Remove your photo?")
        confirm.buttons["Remove"].tap()
        waitFor(app.buttons["toast"], named: "the removed message", "label == %@", "Photo removed.")
    }

    @MainActor
    func test78b_PlayerViewsAProvidersPhotoLarge() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/p/sam-okafor")
        let photo = app.buttons["provider.photo"]
        XCTAssertTrue(photo.waitForExistence(timeout: 20), "Sam's photo on his page")
        photo.tap()
        XCTAssertTrue(app.staticTexts["Sam’s photo"].waitForExistence(timeout: 5), "the view-only photo sheet")
        XCTAssertFalse(app.buttons["Take photo"].exists, "no Take photo on someone else's photo")
        XCTAssertFalse(app.buttons["Remove photo"].exists, "no Remove on someone else's photo")
        app.buttons["provider.photo.cancel"].tap()
        XCTAssertTrue(app.buttons["provider.photo"].waitForExistence(timeout: 5), "back on Sam's page")
    }

    @MainActor
    func test79_CoachChangesAPriceAndOpensShortPricePages() {
        let price = env("VAMO_PRICE")
        let app = launch(as: "alex@demo.vamoverse.app")
        openMe(app)
        scrolledTo(app.buttons["me.lessons"], in: app).tap()
        XCTAssertTrue(app.navigationBars["Lessons"].waitForExistence(timeout: 15), "the Lessons page")
        let row = app.buttons.matching(NSPredicate(format: "identifier == %@ AND label BEGINSWITH %@", "offerings.row", "Private lesson")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15) || scrolledTo(row, in: app).exists, "a private lesson")
        row.tap()
        let amount = app.textFields["price.amount"]
        XCTAssertTrue(amount.waitForExistence(timeout: 15), "the small price sheet")
        XCTAssertTrue(app.descendants(matching: .any)["price.length"].exists, "Length")
        XCTAssertTrue(app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Free to cancel until")).firstMatch.exists, "Free to cancel until")
        XCTAssertTrue(app.buttons["price.details"].exists, "All details")
        replace(amount, with: price)
        dismissKeyboard(app)
        app.buttons["price.save"].tap()
        waitFor(app.buttons["toast"], named: "the saved message", "label == %@", "Saved. New bookings use this.")
        XCTAssertTrue(amount.waitForNonExistence(timeout: 10), "the sheet closes")

        scrolledTo(app.buttons["me.prices"], in: app).tap()
        XCTAssertTrue(app.navigationBars["Prices"].waitForExistence(timeout: 15), "a short Prices page")
        XCTAssertTrue(app.buttons["business.save"].waitForExistence(timeout: 15), "Save on the page")
        XCTAssertTrue(app.buttons["business.save"].isHittable, "Save is on screen without scrolling")
        XCTAssertFalse(app.staticTexts["Cancellation policy"].exists || app.staticTexts["Business settings"].exists, "only prices")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        scrolledTo(app.buttons["me.cancelRules"], in: app).tap()
        XCTAssertTrue(app.navigationBars["Cancellation rules"].waitForExistence(timeout: 15), "a short Cancellation rules page")
        XCTAssertTrue(app.buttons["business.save"].waitForExistence(timeout: 15) && app.buttons["business.save"].isHittable, "Save on screen")
        XCTAssertFalse(app.staticTexts["Business settings"].exists, "only the cancel rules")
        app.buttons["business.save"].tap()
        waitFor(app.buttons["toast"], named: "the saved message", "label == %@", "Saved. New bookings use this.")
    }

    @MainActor
    func test80_PlayerSeesYoureBookedOnTheCoachsPage() {
        let app = launch(as: "maya@demo.vamoverse.app", open: "/p/alex-rivera")
        let row = slowlyScrolledTo(app.buttons["session.row.\(env("VAMO_BOOKED_SESSION"))"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 20), "Maya's booked session on Alex's page")
        XCTAssertTrue(row.label.contains("You’re booked"), "row: \(row.label)")
        XCTAssertFalse(row.label.contains("Full"), "row: \(row.label)")
    }

    @MainActor
    private func openOwnMyPage(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        openMe(app, file: file, line: line)
        let top = app.buttons["me.name"]
        if !top.isHittable { app.swipeDown(); app.swipeDown() }
        top.tap()
        let edit = app.buttons["mypage.edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 15), "the header opens My page", file: file, line: line)
        XCTAssertTrue(app.navigationBars["My page"].exists, "the My page title", file: file, line: line)
        return edit
    }

    @MainActor
    private func assertEditControl(_ edit: XCUIElement, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let screen = app.windows.firstMatch.frame
        XCTAssertTrue(edit.isEnabled, "Edit is enabled", file: file, line: line)
        XCTAssertTrue(edit.isHittable, "Edit is hittable on the loaded My page", file: file, line: line)
        XCTAssertGreaterThanOrEqual(edit.frame.height, 44, "Edit is at least 44 pt tall: \(edit.frame)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(edit.frame.width, screen.width - 40, "Edit spans the card column: \(edit.frame) in \(screen)", file: file, line: line)
    }

    @MainActor
    private func assertProfileOpensThenBackReturns(_ app: XCUIApplication, edit: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.navigationBars["Profile"].waitForExistence(timeout: 15), "Edit opens the existing Profile page", file: file, line: line)
        XCTAssertTrue(app.textFields["profile.name"].waitForExistence(timeout: 15), "the settled Profile shows the name field", file: file, line: line)
        let back = app.navigationBars.buttons.element(boundBy: 0)
        XCTAssertTrue(back.waitForExistence(timeout: 10) && back.isHittable, "the dedicated Back button on Profile", file: file, line: line)
        back.tap()
        XCTAssertTrue(edit.waitForExistence(timeout: 15), "Back returns to My page", file: file, line: line)
        XCTAssertTrue(app.navigationBars["My page"].exists, "the same My page title", file: file, line: line)
        XCTAssertTrue(app.descendants(matching: .any)["mypage.header"].label.contains("Maya Chen"), "the same player's header", file: file, line: line)
    }

    @MainActor
    func test81_MyPageEditOpensProfileAndBackReturns() {
        let app = launch(as: "maya@demo.vamoverse.app")
        let edit = openOwnMyPage(app)
        assertEditControl(edit, in: app)
        edit.tap()
        assertProfileOpensThenBackReturns(app, edit: edit)
    }

    @MainActor
    func test81a_MyPageEditOpensProfileFromACoordinateTapAtItsLiveCenter() {
        let app = launch(as: "maya@demo.vamoverse.app")
        let edit = openOwnMyPage(app)
        assertEditControl(edit, in: app)
        let center = CGVector(dx: edit.frame.midX, dy: edit.frame.midY)
        app.coordinate(withNormalizedOffset: .zero).withOffset(center).tap()
        assertProfileOpensThenBackReturns(app, edit: edit)
    }

    @MainActor
    private func signOutAlert(_ app: XCUIApplication) -> XCUIElement { app.alerts["Sign out?"] }

    @MainActor
    private func openSettingsSignOutDialog(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        openMe(app, file: file, line: line)
        openSettings(app, file: file, line: line)
        let signOut = scrolledTo(app.buttons["settings.signOut"], in: app)
        XCTAssertTrue(signOut.waitForExistence(timeout: 15) && signOut.isHittable, "the Sign out row in Settings", file: file, line: line)
        signOut.tap()
        let alert = signOutAlert(app)
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "the confirmation alert", file: file, line: line)
        XCTAssertTrue(alert.staticTexts["Sign out?"].exists, "the confirmation title", file: file, line: line)
        XCTAssertTrue(alert.staticTexts["I can sign back in."].exists, "the confirmation message", file: file, line: line)
        XCTAssertTrue(alert.buttons["Cancel"].exists && alert.buttons["Cancel"].isHittable, "a visible Cancel in the alert", file: file, line: line)
        XCTAssertTrue(confirmSignOutButton(app).exists && confirmSignOutButton(app).isHittable, "the visible destructive Sign out button in the alert", file: file, line: line)
        XCTAssertEqual(alert.buttons.count, 2, "the alert offers exactly Cancel and Sign out", file: file, line: line)
    }

    @MainActor
    private func confirmSignOutButton(_ app: XCUIApplication) -> XCUIElement {
        signOutAlert(app).buttons["Sign out"]
    }

    @MainActor
    func test82_SettingsSignOutAsksFirstAndCancelStaysSignedIn() {
        let app = launch(as: "maya@demo.vamoverse.app")
        openSettingsSignOutDialog(app)
        signOutAlert(app).buttons["Cancel"].tap()
        XCTAssertTrue(signOutAlert(app).waitForNonExistence(timeout: 10), "Cancel closes the confirmation")
        XCTAssertTrue(app.navigationBars["Settings"].exists, "still on Settings")
        XCTAssertTrue(app.buttons["tab.me"].exists, "still signed in")
        XCTAssertTrue(app.buttons["settings.signOut"].exists, "the Sign out row is still there")
    }

    @MainActor
    func test82a_SettingsSignOutConfirmSignsOutOnce() {
        let app = launch(as: "maya@demo.vamoverse.app")
        openSettingsSignOutDialog(app)
        confirmSignOutButton(app).tap()
        XCTAssertTrue(app.buttons["tab.me"].waitForNonExistence(timeout: 20), "confirming signs out and leaves the signed-in tabs")
    }

    @MainActor
    func test83_PasswordChangeSucceedsAndReturnsToSettingsWithToast() {
        let app = launch(fresh: true, as: "alex@demo.vamoverse.app")
        openMe(app)
        openSettings(app)
        let passwordRow = scrolledTo(app.buttons["me.password"], in: app)
        XCTAssertTrue(passwordRow.waitForExistence(timeout: 20), "Password in the Settings Account section")
        passwordRow.tap()
        let current = app.secureTextFields["password.current"]
        XCTAssertTrue(current.waitForExistence(timeout: 15), "the change-password form")
        focus(current, in: app)
        current.typeText(env("VAMO_PASSWORD"))
        let new = app.secureTextFields["password.new"]
        focus(new, in: app)
        new.typeText("password")
        let confirm = app.secureTextFields["password.confirm"]
        focus(confirm, in: app)
        confirm.typeText("password")
        let save = app.buttons["password.save"]
        XCTAssertTrue(save.waitForExistence(timeout: 10), "Save on the form")
        save.tap()
        XCTAssertTrue(new.waitForExistence(timeout: 10), "a rejected password keeps the form open")
        new.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        new.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        XCTAssertFalse(save.isEnabled, "Save disables when New is cleared")
        new.typeText(env("VAMO_NEW_PASSWORD"))
        confirm.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        confirm.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20))
        confirm.typeText(env("VAMO_NEW_PASSWORD"))
        XCTAssertTrue(save.isEnabled, "Save enables again after retyping")
        save.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 20), "Save returns to Settings")
        XCTAssertEqual(toastText(app), "Password updated", "the changed toast")
    }

    @MainActor
    func test84_CoachEditTimeOpensTheEditor() throws {
        let app = launch(as: "alex@demo.vamoverse.app")
        let tab = app.buttons["tab.calendar"]
        guard tab.waitForExistence(timeout: 20) else { throw XCTSkip("no Calendar tab for the coach seed") }
        tab.tap()
        let slot = app.buttons.matching(identifier: "calendar.gridItem").firstMatch
        guard slot.waitForExistence(timeout: 20) else { throw XCTSkip("no available slot in the seed") }
        slot.tap()
        let edit = app.buttons["calendar.availableEdit"]
        guard edit.waitForExistence(timeout: 10) else { throw XCTSkip("no Edit time pill for the slot") }
        XCTAssertTrue(edit.isHittable, "the Edit time pill is hittable")
        edit.tap()
        XCTAssertTrue(app.buttons["calendar.form.save"].waitForExistence(timeout: 10), "the edit form opens with Save")
        XCTAssertTrue(app.buttons["calendar.form.start"].exists, "the Start row of the editor")
    }

    @MainActor
    func test85_CoachSeesEventDetailsPage() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event name")
        XCTAssertEqual(app.staticTexts["eventDetails.title"].label, env("VAMO_EVENT_TITLE"))
        XCTAssertTrue(app.staticTexts["eventDetails.subtitle"].exists, "the day and time range")
        XCTAssertTrue(app.buttons["eventDetails.edit"].exists, "Edit in Details")
        XCTAssertTrue(app.staticTexts["eventDetails.spots"].exists, "N of M spots taken")
        XCTAssertTrue(app.textFields["eventDetails.search"].exists, "Invite by name or phone number")
        XCTAssertTrue(app.buttons["eventDetails.message"].exists, "Message group")
        XCTAssertTrue(app.buttons["eventDetails.cancel"].exists, "Cancel on its own row")
        XCTAssertTrue(app.staticTexts["eventPlayer.status"].firstMatch.waitForExistence(timeout: 10), "a player status")
        scrolledTo(app.buttons["eventDetails.edit"], in: app).tap()
        XCTAssertTrue(app.textFields["eventForm.title"].waitForExistence(timeout: 10), "Edit opens the offering form")
    }

    @MainActor
    func test86_EventPlayerMenuPerStatus() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let menus = app.buttons.matching(identifier: "eventPlayer.menu")
        guard menus.count > 0 else { throw XCTSkip("no player rows in the seed") }
        menus.firstMatch.tap()
        XCTAssertTrue(app.buttons["event.menu.close"].waitForExistence(timeout: 5), "the player sheet")
        let remind = app.buttons["event.menu.remind"].exists
        let markpaid = app.buttons["event.menu.markpaid"].exists
        let cancelinvite = app.buttons["event.menu.cancelinvite"].exists
        let remove = app.buttons["event.menu.remove"].exists
        if cancelinvite {
            XCTAssertTrue(remind && !markpaid && remove, "invited rows offer reminder, no mark paid, cancel invite plus remove")
        } else if markpaid {
            XCTAssertTrue(remind && remove, "unpaid rows offer reminder, mark paid and remove")
        } else {
            XCTAssertTrue(!remind && remove, "paid rows offer remove only")
        }
        app.buttons["event.menu.close"].tap()
    }

    @MainActor
    func test87_EventPlayerRemoveConfirm() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let before = app.staticTexts["eventDetails.spots"].label
        app.buttons.matching(identifier: "eventPlayer.menu").firstMatch.tap()
        XCTAssertTrue(app.buttons["event.menu.close"].waitForExistence(timeout: 5), "the player sheet")
        guard app.buttons["event.menu.remove"].exists else { throw XCTSkip("first row has no Remove in the seed") }
        app.buttons["event.menu.remove"].tap()
        let confirm = app.alerts.firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "the remove confirmation")
        XCTAssertTrue(confirm.label.contains("from \(env("VAMO_EVENT_TITLE"))?"), "remove dialog: \(confirm.label)")
        confirm.buttons["Back"].tap()
        XCTAssertTrue(app.buttons["event.menu.close"].waitForExistence(timeout: 5), "Back returns to the sheet")
        app.buttons["event.menu.remove"].tap()
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5), "the remove confirmation again")
        app.alerts.firstMatch.buttons["Remove"].tap()
        waitFor(app.buttons["toast"], named: "the removed message", "label == %@", "\(env("VAMO_EVENT_FIRST")) removed.")
        XCTAssertNotEqual(app.staticTexts["eventDetails.spots"].label, before, "both spot counts go down")
    }

    @MainActor
    func test88_EventPlayerMarkPaidAndRemind() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let menus = app.buttons.matching(identifier: "eventPlayer.menu")
        var acted = false
        for i in 0..<menus.count {
            menus.element(boundBy: i).tap()
            guard app.buttons["event.menu.close"].waitForExistence(timeout: 5) else { continue }
            if app.buttons["event.menu.markpaid"].exists {
                app.buttons["event.menu.markpaid"].tap()
                waitFor(app.buttons["toast"], named: "the paid message", "label == %@", "\(env("VAMO_EVENT_PAYER")) sees it as paid.")
                acted = true
                break
            }
            if app.buttons["event.menu.remind"].exists && !app.buttons["event.menu.cancelinvite"].exists {
                app.buttons["event.menu.remind"].tap()
                waitFor(app.buttons["toast"], named: "the reminder message", "label BEGINSWITH %@", "Reminder sent to")
                acted = true
                break
            }
            app.buttons["event.menu.close"].tap()
        }
        XCTAssertTrue(acted, "an unpaid row for mark paid or remind in the seed")
    }

    @MainActor
    func test89_EventInviteSearchRenders() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let search = app.textFields["eventDetails.search"]
        scrolledTo(search, in: app).tap()
        search.typeText(env("VAMO_EVENT_SEARCH"))
        let invite = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "event.invite.")).firstMatch
        XCTAssertTrue(invite.waitForExistence(timeout: 10), "an Invite suggestion with avatar, name and parent line")
        search.tap()
        search.typeText("zzz-no-such-player")
        XCTAssertTrue(app.staticTexts["event.invite.empty"].waitForExistence(timeout: 10), "no match tells you to enter a phone number")
        search.tap()
        search.typeText("5550100")
        XCTAssertTrue(app.staticTexts["event.invite.phoneRow"].waitForExistence(timeout: 10), "the text-an-invite row at 7 digits")
        XCTAssertTrue(app.buttons["event.invite.phone"].exists, "Invite on the phone row")
    }

    @MainActor
    func test89b_EventInviteActions() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let search = app.textFields["eventDetails.search"]
        scrolledTo(search, in: app).tap()
        search.typeText(env("VAMO_EVENT_SEARCH"))
        let invite = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "event.invite.")).firstMatch
        XCTAssertTrue(invite.waitForExistence(timeout: 10), "an Invite suggestion")
        invite.tap()
        waitFor(app.buttons["toast"], named: "the invite message", "label BEGINSWITH %@", "Invite sent to")
        search.tap()
        search.typeText("5550100")
        XCTAssertTrue(app.staticTexts["event.invite.phoneRow"].waitForExistence(timeout: 10), "the text-an-invite row")
        app.buttons["event.invite.phone"].tap()
        waitFor(app.buttons["toast"], named: "the texted message", "label == %@", "Invite texted.")
    }

    @MainActor
    func testE2_CoachOpensEventDetailsFromChat() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        scrolledTo(app.buttons["eventDetails.message"], in: app).tap()
        let composer = app.textViews["conversation.composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 15), "the event conversation")
        app.buttons["group.menu"].tap()
        app.buttons["group.menu.details"].tap()
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 15), "chat Details opens the same event page")
        XCTAssertEqual(app.staticTexts["eventDetails.title"].label, env("VAMO_EVENT_TITLE"))
    }

    @MainActor
    func test90b_EventWaitlistRenders() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let row = app.descendants(matching: .any)["event.waitlist.\(env("VAMO_EVENT_WAITLIST"))"]
        XCTAssertTrue(scrolledTo(row, in: app).waitForExistence(timeout: 10), "the Waitlist row")
        app.buttons["event.waitlist.\(env("VAMO_EVENT_WAITLIST")).more"].tap()
        XCTAssertTrue(app.buttons["event.menu.remove"].waitForExistence(timeout: 5), "Remove on a waitlisted row")
        app.buttons["event.menu.close"].tap()
    }

    @MainActor
    func test90_EventWaitlistRowAndNameTap() throws {
        let app = launch(as: "alex@demo.vamoverse.app", open: "/sessions/\(env("VAMO_EVENT_SESSION"))")
        XCTAssertTrue(app.staticTexts["eventDetails.title"].waitForExistence(timeout: 20), "the event page")
        let names = app.buttons.matching(identifier: "eventPlayer.name")
        guard names.count > 0 else { throw XCTSkip("no player rows in the seed") }
        names.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["student.header"].waitForExistence(timeout: 10), "the student's page")
    }

    @MainActor
    func test91_ConnectorSettingsToAllow() throws {
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        openSettings(app, file: #filePath, line: #line)
        let row = scrolledTo(app.buttons["settings.connectAgents"], in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10), "Connect AI agents last in General")
        row.tap()
        let addOther = app.buttons["connect.add.other"]
        let allDone = app.staticTexts["All your agents are connected."]
        XCTAssertTrue(addOther.waitForExistence(timeout: 10) || allDone.waitForExistence(timeout: 2), "the Connect page")
        guard addOther.exists else { return }
        addOther.tap()
        XCTAssertTrue(app.buttons["connect.next"].waitForExistence(timeout: 10), "the provider steps")
        XCTAssertTrue(app.buttons["connect.copyAddress"].exists, "Copy on the address box")
        app.buttons["connect.next"].tap()
        XCTAssertTrue(app.staticTexts["connect.signingIn"].waitForExistence(timeout: 10), "the Allow screen")
        XCTAssertTrue(app.buttons["connect.allow"].exists, "Allow")
        XCTAssertTrue(app.buttons["connect.cancel"].exists, "Cancel")
        app.buttons["connect.cancel"].tap()
        XCTAssertTrue(app.buttons["connect.next"].waitForExistence(timeout: 10), "Cancel returns to the steps")
    }

    @MainActor
    func test92_ConnectorEmptyStateListsAllAgentsOnce() throws {
        let app = launch(as: "maya@demo.vamoverse.app")
        openMe(app)
        openSettings(app, file: #filePath, line: #line)
        scrolledTo(app.buttons["settings.connectAgents"], in: app).tap()
        XCTAssertTrue(app.staticTexts["connect.empty"].waitForExistence(timeout: 10) || app.buttons["connect.add.claude"].waitForExistence(timeout: 10), "the Connect page")
        if app.staticTexts["connect.empty"].exists {
            XCTAssertTrue(app.buttons["connect.add.claude"].exists, "Claude offered")
            XCTAssertTrue(app.buttons["connect.add.chatgpt"].exists, "ChatGPT offered")
            XCTAssertTrue(app.buttons["connect.add.other"].exists, "Other assistant offered")
        }
        let manageCount = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "connect.manage.")).count
        let addCount = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "connect.add.")).count
        XCTAssertLessThanOrEqual(manageCount + addCount, 3, "no agent listed twice")
    }
}
