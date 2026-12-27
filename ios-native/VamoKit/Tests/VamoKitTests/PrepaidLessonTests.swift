import Foundation
import Testing
@testable import VamoKit

struct PrepaidLessonTests {
    private func recordedData(_ file: String) throws -> Data {
        let match = FixtureTests.fixtures.first(where: { $0.file == file })
        return try #require(match).data
    }

    private func derivedBytes(_ file: String, key: String, value: Any?) throws -> Data {
        let parsed = try JSONSerialization.jsonObject(with: try recordedData(file))
        var root = try #require(parsed as? [String: Any])
        root[key] = value ?? NSNull()
        return try JSONSerialization.data(withJSONObject: root)
    }

    @Test func theOptionLabelAndTheTagAreTheExactR4Wording() {
        let one = PrepaidLesson.optionLabel(left: 1)
        let six = PrepaidLesson.optionLabel(left: 6)
        #expect(one == "Use a prepaid lesson (1 left)")
        #expect(six == "Use a prepaid lesson (6 left)")
        #expect(PrepaidLesson.tag == "Prepaid")
    }

    @Test func theCancelSentenceNamesTheWindowAndTheLessonComingBack() {
        #expect(PrepaidLesson.cancelSentence(windowHours: 24) == "Free to cancel until 24 hours before. Cancel by then and you get the prepaid lesson back. If you cancel later, it’s used up.")
        #expect(PrepaidLesson.cancelSentence(windowHours: 0) == "Free to cancel until it starts. Cancel by then and you get the prepaid lesson back.")
        #expect(PrepaidLesson.lateSentence(windowHours: 24) == "It’s less than 24 hours away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back.")
        #expect(PrepaidLesson.cancelSentence(windowHours: 168) == "Free to cancel until 7 days before. Cancel by then and you get the prepaid lesson back. If you cancel later, it’s used up.")
        #expect(PrepaidLesson.lateSentence(windowHours: 168) == "It’s less than 7 days away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back.")
    }

    @Test func prepaidIsAvailableOnlyWithCreditsForOnePlayerOnANonFullSession() {
        let normal = PrepaidLesson.available(credits: 3, playerCount: 1, full: false, eligible: true)
        let noPlayerYet = PrepaidLesson.available(credits: 3, playerCount: 0, full: false, eligible: true)
        let noCredits = PrepaidLesson.available(credits: 0, playerCount: 1, full: false, eligible: true)
        let twoPlayers = PrepaidLesson.available(credits: 3, playerCount: 2, full: false, eligible: true)
        let full = PrepaidLesson.available(credits: 3, playerCount: 1, full: true, eligible: true)
        let negative = PrepaidLesson.available(credits: -1, playerCount: 1, full: false, eligible: true)
        let needsApproval = PrepaidLesson.available(credits: 3, playerCount: 1, full: false, eligible: false)
        #expect(normal)
        #expect(!noPlayerYet)
        #expect(!noCredits)
        #expect(!twoPlayers)
        #expect(!full)
        #expect(!negative)
        #expect(!needsApproval)
    }

    @Test func theLessonIsPaidWithPrepaidOnlyWhenItIsAvailableAndChosen() {
        let chosen = PrepaidLesson.pays(available: true, chosen: true)
        let declined = PrepaidLesson.pays(available: true, chosen: false)
        let unavailable = PrepaidLesson.pays(available: false, chosen: true)
        let neither = PrepaidLesson.pays(available: false, chosen: false)
        #expect(chosen)
        #expect(!declined)
        #expect(!unavailable)
        #expect(!neither)
    }

    @Test func aDueBookingOffersPrepaidOnlyWhenTheServerReportsLessonsLeft() {
        let some = PrepaidLesson.offered(left: 4)
        let none = PrepaidLesson.offered(left: 0)
        let missing = PrepaidLesson.offered(left: nil)
        let negative = PrepaidLesson.offered(left: -2)
        #expect(some == 4)
        #expect(none == nil)
        #expect(missing == nil)
        #expect(negative == nil)
    }

    @Test func aBookingDetailWithoutTheFieldStillDecodesAndOffersNothing() throws {
        let detail = try FixtureTests.decode(try recordedData("bookings.get.hitter.json"), as: BookingDetail.self)
        let offered = PrepaidLesson.offered(left: detail.prepaidLessonsLeft)
        #expect(detail.prepaidLessonsLeft == nil)
        #expect(offered == nil)
    }

    @Test func aBookingDetailCarriesTheServersLessonsLeftAndNothingElseIsDerivedFromIt() throws {
        let data = try derivedBytes("bookings.get.hitter.json", key: "prepaidLessonsLeft", value: 3)
        let detail = try FixtureTests.decode(data, as: BookingDetail.self)
        let baseline = try FixtureTests.decode(try recordedData("bookings.get.hitter.json"), as: BookingDetail.self)
        let offered = PrepaidLesson.offered(left: detail.prepaidLessonsLeft)
        #expect(detail.prepaidLessonsLeft == 3)
        #expect(offered == 3)
        #expect(detail.booking == baseline.booking)
        #expect(detail.headline == baseline.headline)
        #expect(detail.paidCents == baseline.paidCents)
    }

    @Test func aCreatedBookingCarriesTheCheckoutBookingIdsWhenTheServerSendsThemAndNilOtherwise() throws {
        let plain = try FixtureTests.decode(try recordedData("bookings.create.parent.two-kids.json"), as: BookingCreated.self)
        let data = try derivedBytes("bookings.create.parent.two-kids.json", key: "checkoutBookingIds", value: ["bkg_a", "bkg_b"])
        let batch = try FixtureTests.decode(data, as: BookingCreated.self)
        #expect(plain.checkoutBookingIds == nil)
        #expect(batch.checkoutBookingIds == ["bkg_a", "bkg_b"])
        #expect(batch.bookings == plain.bookings)
        #expect(batch.manageUrl == plain.manageUrl)
    }

    @Test func theUsePrepaidCommandNameAndInputAreExactlyTheServersContract() throws {
        let command = Call<BookingInput, BookingDetail>.usePrepaidLesson
        let withToken = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(BookingInput(bookingId: "bkg_1", token: "abc")))
        let withoutToken = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(BookingInput(bookingId: "bkg_1")))
        let a = try #require(withToken as? [String: Any])
        let b = try #require(withoutToken as? [String: Any])
        #expect(command.operation.name == "usePrepaidLesson")
        #expect(a["bookingId"] as? String == "bkg_1" && a["token"] as? String == "abc")
        #expect(b["bookingId"] as? String == "bkg_1" && b["token"] == nil)
    }

    @Test func aPrepaidBookingSendsUseCreditWithNoMethodAndAMoneyBookingSendsUseCreditFalseWithItsMethod() throws {
        let prepaid = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(
            CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1"], useCredit: true, requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b10")))
        let money = try JSONSerialization.jsonObject(with: try VamoJSON.encoder().encode(
            CreateBookingInput(sessionId: "ses_1", playerIds: ["ply_1"], useCredit: false, method: "venmo", requestId: "8f1d4c52-0d3e-4a59-9a43-2f4d8a6c7b11")))
        let a = try #require(prepaid as? [String: Any])
        let b = try #require(money as? [String: Any])
        #expect(a["useCredit"] as? Bool == true && a["method"] == nil)
        #expect(b["useCredit"] as? Bool == false && b["method"] as? String == "venmo")
    }

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("SessionScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("PREPAID gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: PrepaidLessonTests.appSources != nil)) func theBookPanelOffersPrepaidFirstAndSendsUseCreditOnlyWhenItIsTheChosenWay() throws {
        let screen = try Self.source("SessionScreen.swift")
        let panel: String = {
            guard let from = screen.range(of: "private struct BookPanel: View {") else { return "" }
            return String(screen[from.lowerBound...])
        }()
        let body = Self.section(of: panel, from: "    private var paySection: some View {", to: "    private func next() {")
        let book = Self.section(of: panel, from: "    private func book(sent: Bool = false) {", to: "\n    }\n")
        let stateIsPrepaidChosenNotUseCredit = panel.contains("@State private var prepaid = true") && !panel.contains("useCredit &&") && !panel.contains("@State private var useCredit")
        let availabilityFromTheModelRule = panel.contains("PrepaidLesson.available(credits: page.credits, playerCount: playerIds.count, full: full,") && panel.contains("eligible: eligibility?.eligible == true && eligibility?.needsApproval != true)") && panel.contains("PrepaidLesson.pays(available: prepaidAvailable, chosen: prepaid)")
        let prepaidRowComesBeforeTheMoneyOptions = body.contains("PrepaidOptionRow(left: page.credits, selected: creditPays) { prepaid = true }") && body.range(of: "PrepaidOptionRow(")?.lowerBound ?? body.endIndex < body.range(of: "PayOptionPicker(")?.lowerBound ?? body.startIndex
        let pickingAMoneyWayLeavesPrepaid = body.contains("method = picked\n                        prepaid = false")
        let requestUsesTheChosenWayOnly = book.contains("useCredit: creditPays,") && book.contains("method: creditPays ? nil : chosen?.method")
        let labelIsBookForPrepaid = panel.contains("if creditPays { return \"Book\" }")
        let noLegacyToggle = !screen.contains("Use your package")
        #expect(!panel.isEmpty && !body.isEmpty && !book.isEmpty)
        #expect(stateIsPrepaidChosenNotUseCredit)
        #expect(availabilityFromTheModelRule)
        #expect(prepaidRowComesBeforeTheMoneyOptions)
        #expect(pickingAMoneyWayLeavesPrepaid)
        #expect(requestUsesTheChosenWayOnly)
        #expect(labelIsBookForPrepaid)
        #expect(noLegacyToggle)
    }

    @Test(.enabled(if: PrepaidLessonTests.appSources != nil)) func aDueBookingShowsUsePrepaidFromTheServersCountAndRunsTheOneCommandWithoutDerivingEligibility() throws {
        let screen = try Self.source("BookingScreen.swift")
        let action = Self.section(of: screen, from: "    private func usePrepaid() async {", to: "    private func pay() async {")
        let offer = Self.section(of: screen, from: "if let left = PrepaidLesson.offered(left: detail.prepaidLessonsLeft)", to: "if let change = detail.changeMethod")
        let gatedByTheServerCountOnly = offer.contains("if let left = PrepaidLesson.offered(left: detail.prepaidLessonsLeft), status != \"invited\", booking.paymentStatus != \"charging\", booking.paymentStatus != \"credit\", booking.paymentStatus != \"paid\", booking.paymentStatus != \"paid_external\", booking.payMethod == nil {") && !offer.contains("credits") && !offer.contains("paidCents")
        let labelFromTheModel = offer.contains("Text(PrepaidLesson.optionLabel(left: left))") && offer.contains(".accessibilityIdentifier(\"booking.usePrepaid\")")
        let oneCommandWithTheBookingAndToken = action.contains("session.api.run(.usePrepaidLesson, BookingInput(bookingId: booking.id, token: token))") && Self.count(of: "session.api.run(", in: action) == 1
        let rereadsOnRefusalAndNeverResubmits = action.contains("if outcome == nil { await reload() } else {") && action.contains("session.dataChanged()") && Self.count(of: "usePrepaid()", in: action) == 1 && !action.contains("while ")
        let viewerGuarded = action.contains("guard captured != nil, checkoutScope(session) == captured else { return }")
        #expect(!action.isEmpty && !offer.isEmpty)
        #expect(gatedByTheServerCountOnly)
        #expect(labelFromTheModel)
        #expect(oneCommandWithTheBookingAndToken)
        #expect(rereadsOnRefusalAndNeverResubmits)
        #expect(viewerGuarded)
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }
}
