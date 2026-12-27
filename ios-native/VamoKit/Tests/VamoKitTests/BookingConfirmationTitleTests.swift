import Foundation
import Testing
@testable import VamoKit

struct BookingConfirmationTitleTests {
    private static let childTitle = "Noah is booked with Alex · Sat 9:00 AM"

    private func recordedData(_ file: String) throws -> Data {
        let match = FixtureTests.fixtures.first(where: { $0.file == file })
        return try #require(match).data
    }

    private func derived(_ file: String, setting changes: [String: Any?] = [:], headline: [String: Any?] = [:], booking: [String: Any?] = [:]) throws -> BookingDetail {
        let data = try recordedData(file)
        let parsed = try JSONSerialization.jsonObject(with: data)
        var root = try #require(parsed as? [String: Any])
        var payload = root
        for (key, value) in changes { payload[key] = value ?? NSNull() }
        if !headline.isEmpty {
            var current = (payload["headline"] as? [String: Any]) ?? [:]
            for (key, value) in headline { current[key] = value ?? NSNull() }
            payload["headline"] = current
        }
        if !booking.isEmpty {
            var current = (payload["booking"] as? [String: Any]) ?? [:]
            for (key, value) in booking { current[key] = value ?? NSNull() }
            payload["booking"] = current
        }
        root = payload
        let rebuilt = try JSONSerialization.data(withJSONObject: root)
        return try FixtureTests.decode(rebuilt, as: BookingDetail.self)
    }

    @Test func theRecordedBookingsCarryNoConfirmationTitleSoTheDecoderReadsNilAndTheExistingHeadlineStays() throws {
        let files = ["bookings.get.player.json", "bookings.get.player.how-to-pay-card-first.json", "bookings.get.parent.order.json"]
        var titles: [String?] = []
        var headlines: [String] = []
        for file in files {
            let detail = try FixtureTests.decode(try recordedData(file), as: BookingDetail.self)
            titles.append(detail.confirmationTitle)
            headlines.append(BookingHeadlineText.make(detail).title)
        }
        let expected = try files.map { try FixtureTests.decode(try recordedData($0), as: BookingDetail.self).headline.title }
        #expect(titles == [String?](repeating: nil, count: files.count))
        #expect(headlines == expected)
    }

    @Test func aDerivedPayloadWithTheOptionalTitleDecodesItAndAnExplicitNullOrBlankKeepsTheExistingUI() throws {
        let present = try derived("bookings.get.player.json", setting: ["confirmationTitle": Self.childTitle])
        let explicitNull = try derived("bookings.get.player.json", setting: ["confirmationTitle": nil])
        let blank = try derived("bookings.get.player.json", setting: ["confirmationTitle": "   "])
        let empty = try derived("bookings.get.player.json", setting: ["confirmationTitle": ""])
        #expect(present.confirmationTitle == Self.childTitle)
        #expect(explicitNull.confirmationTitle == nil)
        #expect(BookingHeadlineText.make(present).title == Self.childTitle)
        #expect(BookingHeadlineText.make(explicitNull).title == "You’re booked")
        #expect(BookingHeadlineText.make(blank).title == "You’re booked")
        #expect(BookingHeadlineText.make(empty).title == "You’re booked")
    }

    @Test func theSuppliedTitleIsRenderedVerbatimAndTheSubtitleDropsTheChildNameOnlyWhenItIsSupplied() throws {
        let withTitle = try derived("bookings.get.player.json", setting: ["confirmationTitle": Self.childTitle])
        let without = try derived("bookings.get.player.json")
        let shown = BookingHeadlineText.make(withTitle)
        let fallback = BookingHeadlineText.make(without)
        #expect(shown.title == Self.childTitle)
        #expect(shown.subtitle == withTitle.session.title)
        #expect(!shown.subtitle.contains(withTitle.playerName))
        #expect(fallback.title == "You’re booked")
        #expect(fallback.subtitle == "\(without.playerName) · \(without.session.title)")
    }

    @Test func aBodyAndASeriesSummaryAreKeptAndNeverPromoteOneMembersNameIntoTheSubtitle() {
        let withBody = BookingHeadlineText.make(title: "You’re booked", body: "Bring water", summaryText: nil, playerName: "Noah Lee", sessionTitle: "Orange ball", confirmationTitle: Self.childTitle)
        let series = BookingHeadlineText.make(title: "You’re booked", body: "x", summaryText: "Noah · 4 Saturdays · $120", playerName: "Noah Lee", sessionTitle: "Orange ball", confirmationTitle: Self.childTitle)
        let none = BookingHeadlineText.make(title: "You’re booked", body: "Bring water", summaryText: nil, playerName: "Noah Lee", sessionTitle: "Orange ball", confirmationTitle: nil)
        #expect(withBody.title == Self.childTitle && withBody.subtitle == "Orange ball · Bring water")
        #expect(series.title == Self.childTitle && series.subtitle == "Noah · 4 Saturdays · $120")
        #expect(none.title == "You’re booked" && none.subtitle == "Noah Lee · Orange ball · Bring water")
    }

    @Test func theSuppliedTitleOnlyReplacesTheNeutralConfirmedHeadlineOfAnOwnerView() throws {
        let supplied: [String: Any?] = ["confirmationTitle": Self.childTitle]
        let neutral = try derived("bookings.get.player.json", setting: supplied)
        let providerChanges: [String: Any?] = ["confirmationTitle": Self.childTitle, "access": "provider"]
        let provider = try derived("bookings.get.player.json", setting: providerChanges)
        let waiting = try derived("bookings.get.player.json", setting: supplied, headline: ["tone": "wait"])
        let bad = try derived("bookings.get.player.json", setting: supplied, headline: ["tone": "bad"])
        let held = try derived("bookings.get.player.json", setting: supplied, booking: ["status": "held"])
        let invited = try derived("bookings.get.player.json", setting: supplied, booking: ["status": "invited"])
        let cancelled = try derived("bookings.get.player.json", setting: supplied, booking: ["status": "cancelled"])
        let declined = try derived("bookings.get.player.how-to-pay-card-first.json", setting: supplied)
        let titles = [provider, waiting, bad, held, invited, cancelled, declined].map { BookingHeadlineText.make($0).title }
        let originals = [provider, waiting, bad, held, invited, cancelled, declined].map { $0.headline.title }
        #expect(BookingHeadlineText.make(neutral).title == Self.childTitle)
        #expect(titles == originals)
    }

    @Test func theApplicabilityRuleIsOwnerConfirmedAndGoodOnly() {
        let rows: [(String, String, String, Bool)] = [
            ("owner", "confirmed", "good", true), ("provider", "confirmed", "good", false), ("owner", "confirmed", "wait", false),
            ("owner", "confirmed", "bad", false), ("owner", "held", "good", false), ("owner", "invited", "wait", false),
            ("owner", "cancelled", "bad", false), ("owner", "attended", "good", false), ("visitor", "confirmed", "good", false),
        ]
        let results = rows.map { BookingHeadlineText.confirmationApplies(access: $0.0, status: $0.1, tone: $0.2) }
        let expected = rows.map { $0.3 }
        #expect(results == expected)
    }

    @Test func thePresenterTakesTheServerReadBookingDetailAndTheTitleNeverComesFromThePlayerNameOrSelection() throws {
        let titled = try derived("bookings.get.player.json", setting: ["confirmationTitle": Self.childTitle, "playerName": "Noah Lee and Leo Lee"])
        let combinedLabelWithoutTitle = try derived("bookings.get.player.json", setting: ["playerName": "Noah Lee and Leo Lee"])
        let presenter: (BookingDetail) -> BookingHeadlineText = BookingHeadlineText.make
        #expect(presenter(titled).title == Self.childTitle)
        #expect(!presenter(titled).title.contains("Leo"))
        #expect(presenter(combinedLabelWithoutTitle).title == "You’re booked")
    }

    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("BookingScreen.swift").path) ? candidate : nil
    }()

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CONFIRMATION WIRING gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: BookingConfirmationTitleTests.appSources != nil)) func theBookingScreenRendersTheHeadlineOnlyThroughThePresenterAndNothingElseReadsTheTitle() throws {
        let root = try #require(Self.appSources)
        let booking = try String(contentsOf: root.appendingPathComponent("BookingScreen.swift"), encoding: .utf8)
        let session = try String(contentsOf: root.appendingPathComponent("SessionScreen.swift"), encoding: .utf8)
        let components = try String(contentsOf: root.appendingPathComponent("Components.swift"), encoding: .utf8)
        let rendersThroughPresenter = booking.contains("detail.headline.title") && booking.contains("detail.headline.body".lowercased()) && booking.contains("if let title = detail.confirmationTitle")
        let readsTitleOnlyInThePresenter = booking.components(separatedBy: "confirmationTitle").count - 1 == 1 && !session.contains("confirmationTitle") && !components.contains("confirmationTitle")
        let confirmationBlock: String = {
            guard let from = booking.range(of: "if let title = detail.confirmationTitle"), let to = booking.range(of: "\"booking.confirmation\"", range: from.upperBound..<booking.endIndex) else { return "" }
            return String(booking[from.lowerBound..<to.upperBound])
        }()
        let noPlayerNameTitle = !confirmationBlock.isEmpty && !confirmationBlock.contains("playerName")
        let findBadgeUntouched = components.contains("case \"booked\": (Labels.shared.sessionMineCopy(state, fallback: \"You’re booked\"), \"success\")")
        let sessionLinkUntouched = session.contains("SessionPeopleCard(") && session.contains("SessionPeopleCard.BookingLine(id: active.id, text: text, status:")
        print("CONFIRMATION WIRING executed: booking chars=\(booking.count)")
        #expect(rendersThroughPresenter)
        #expect(readsTitleOnlyInThePresenter)
        #expect(noPlayerNameTitle)
        #expect(findBadgeUntouched)
        #expect(sessionLinkUntouched)
    }

    @Test func theHeldSpotReadsTheServersWordsAndFallsBackWithoutThem() throws {
        let two = try derived("bookings.get.player.json", setting: ["hold": ["expiresAt": "2026-12-20T18:07:00.000Z", "text": "Pay $62.11 by card to keep Mia and Leo’s spots (until 6:07 PM).", "payLabel": "Pay", "letGoLabel": "Let go"]])
        #expect(two.hold?.text == "Pay $62.11 by card to keep Mia and Leo’s spots (until 6:07 PM).")
        #expect(two.hold?.payLabel == "Pay")
        let saves = try derived("bookings.get.player.json", setting: ["hold": ["expiresAt": "2026-12-20T18:07:00.000Z", "text": "Save a card to keep Mia’s spot (until 6:07 PM). Nothing is charged now.", "payLabel": "Save card", "letGoLabel": "Let go"]])
        #expect(saves.hold?.payLabel == "Save card")
        #expect(saves.hold?.text.contains("Nothing is charged now.") == true)
        let none = try derived("bookings.get.player.json", setting: ["hold": nil])
        #expect(none.hold == nil)
        let missing = try FixtureTests.decode(try recordedData("bookings.get.player.json"), as: BookingDetail.self)
        #expect(missing.hold == nil)
    }

    @Test(.enabled(if: BookingConfirmationTitleTests.appSources != nil)) func theHeldSpotShowsTheServersTextAndLabel() throws {
        let root = try #require(Self.appSources)
        let booking = try String(contentsOf: root.appendingPathComponent("BookingScreen.swift"), encoding: .utf8)
        #expect(booking.contains("if let hold = detail.hold {"))
        #expect(booking.contains("Text(hold.text)"))
        #expect(booking.contains("pageButton(hold.payLabel, kind: .pay, id: \"booking.pay\")"))
        #expect(booking.contains("pageButton(\"Pay to confirm\", kind: .pay, id: \"booking.pay\")"))
        #expect(!booking.contains("paysNow"))
    }
}
