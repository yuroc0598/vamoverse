import Foundation
import Testing
@testable import VamoKit

struct UX61SuccessorTests {
    private static func row(_ kind: String, worked: String? = nil, recap: String? = nil) -> LessonHistoryRow {
        LessonHistoryRow(sessionId: "s", playerId: "p", title: "T", kind: kind, dateText: "Nov 23", timeText: "5–6 PM", paymentText: "Paid", hasRecap: recap != nil, workedOnText: worked, recapPreview: recap)
    }

    @Test func theHistoryFilterSplitsPrivateAndGroupAndTitlesTheSectionLikeFrame40() {
        let rows = [Self.row("private"), Self.row("group"), Self.row("semi_private"), Self.row("hitting"), Self.row("camp")]
        #expect(LessonHistoryFilter.allCases.map(\.label) == ["All", "Private", "Group", "Camps"])
        #expect(LessonHistoryFilter.all.rows(rows).count == 5 && LessonHistoryFilter.privateLessons.rows(rows).map(\.kind) == ["private", "hitting"] && LessonHistoryFilter.group.rows(rows).map(\.kind) == ["group", "semi_private"] && LessonHistoryFilter.camps.rows(rows).map(\.kind) == ["camp"])
        #expect(LessonHistoryFilter.privateLessons.sectionTitle == "PRIVATE LESSONS" && LessonHistoryFilter.group.sectionTitle == "GROUP LESSONS" && LessonHistoryFilter.camps.sectionTitle == "CAMPS" && LessonHistoryFilter.all.sectionTitle == "PAST LESSONS")
    }

    @Test func aRowShowsWorkedOnThenTheFirstRecapLineWhenTheServerSendsThemElseTheFacts() {
        #expect(LessonHistoryFilter.detailLines(Self.row("private", worked: "Forehand · Footwork", recap: "Split step before every ball.")) == ["Forehand · Footwork", "Split step before every ball."])
        #expect(LessonHistoryFilter.detailLines(Self.row("private", worked: "Backhand · Footwork")) == ["Backhand · Footwork"])
        #expect(LessonHistoryFilter.detailLines(Self.row("private", worked: "Serve, Footwork", recap: nil)) == ["Serve · Footwork"], "the server's comma wording shows with the mock's dot separator")
        #expect(LessonHistoryFilter.detailLines(Self.row("group")) == ["5–6 PM · Paid"])
        let decoded = try? VamoJSON.decoder().decode(LessonHistoryRow.self, from: Data(#"{"sessionId":"s","playerId":"p","title":"Private lesson","kind":"private","dateText":"Nov 23","timeText":"5–6 PM","paymentText":"Paid","hasRecap":true,"workedOnText":"Forehand","recapPreview":"Split step."}"#.utf8))
        #expect(decoded?.workedOnText == "Forehand" && decoded?.recapPreview == "Split step.")
        let older = try? VamoJSON.decoder().decode(LessonHistoryRow.self, from: Data(#"{"sessionId":"s","playerId":"p","title":"Private lesson","kind":"private","dateText":"Nov 23","timeText":"5–6 PM","paymentText":null,"hasRecap":false}"#.utf8))
        #expect(older != nil && older?.workedOnText == nil && older?.recapPreview == nil)
    }

    @Test func theInviteSentScreenMatchesFrame129InTheProviderZone() throws {
        let player = try VamoJSON.decoder().decode(InviteTargets.Player.self, from: Data(#"{"id":"pl","displayName":"Maya Chen","isChild":false,"guardianName":null}"#.utf8))
        let start = ISO8601DateFormatter().date(from: "2026-12-01T23:00:00Z")!
        let slot = OpenAvailability.Slot(slotToken: "t", startsAt: start, endsAt: start.addingTimeInterval(3600), courtId: "c", courtName: nil, priceCents: 9000, priceText: "$90")
        let sent = InviteSent.make(player: player, kind: "private", slot: slot, zone: "America/Los_Angeles")
        #expect(sent.heading == "Invite sent to Maya Chen" && sent.waiting == "Waiting for Maya.")
        #expect(sent.rows.map(\.label) == ["Session", "When", "Price"] && sent.rows.map(\.value) == ["Private lesson", "Tue, Dec 1 · 3–4 PM", "$90"])
        #expect(InviteSent.make(player: player, kind: "hitting", slot: slot, zone: "America/Los_Angeles").rows[0].value == "Paid hitting" && InviteSent.done == "Done")
    }

    @Test func theWhenLineSharesTheMeridiemKeepsMinutesAndCrossesNoonCorrectly() {
        func when(_ s: String, _ e: String) -> String { InviteSent.whenText(start: ISO8601DateFormatter().date(from: s)!, end: ISO8601DateFormatter().date(from: e)!, zone: "America/Los_Angeles") }
        #expect(when("2026-12-01T20:00:00Z", "2026-12-01T21:30:00Z") == "Tue, Dec 1 · 12–1:30 PM" || when("2026-12-01T20:00:00Z", "2026-12-01T21:30:00Z") == "Tue, Dec 1 · 12–1:30 PM")
        #expect(when("2026-12-01T19:00:00Z", "2026-12-01T21:00:00Z") == "Tue, Dec 1 · 11 AM–1 PM")
        #expect(when("2026-12-01T02:30:00Z", "2026-12-01T03:30:00Z") == "Mon, Nov 30 · 6:30–7:30 PM")
        #expect(when("2026-12-01T17:00:00Z", "2026-12-01T18:00:00Z") == "Tue, Dec 1 · 9–10 AM")
    }

    private static func recorded(_ name: String) -> Data? {
        if let dir = ProcessInfo.processInfo.environment["VAMO_FIXTURES_DIR"] { return try? Data(contentsOf: URL(fileURLWithPath: dir).appendingPathComponent(name)) }
        return try? Data(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures").appendingPathComponent(name))
    }

    @Test(.enabled(if: UX61SuccessorTests.recorded("lessons.history.player.preview.json") != nil), arguments: ["lessons.history.player.preview.json", "lessons.history.parent.preview.json"])
    func theRecordedHistoryPreviewFixturesDecodeWithTheOptionalLines(_ file: String) throws {
        let history: LessonsHistory = try APIClient.decode(try #require(Self.recorded(file)), status: 200, label: "fixture")
        #expect(!history.history.isEmpty && history.history.contains { $0.workedOnText != nil || $0.recapPreview != nil })
        #expect(history.history.allSatisfy { ($0.recapPreview?.count ?? 0) <= 80 })
    }

    @Test(.enabled(if: UX61SuccessorTests.recorded("clients.get.coach.history.preview.json") != nil)) func theRecordedCoachHistoryPreviewDecodesThroughTheStudentModel() throws {
        let student: ClientDetail = try APIClient.decode(try #require(Self.recorded("clients.get.coach.history.preview.json")), status: 200, label: "fixture")
        #expect((student.history ?? []).contains { $0.workedOnText != nil || $0.recapPreview != nil })
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !UX61SuccessorTests.source("InviteSentScreen.swift").isEmpty)) func theScreensWireTheFilterIdentityRowsInviteSentAndBookBeforeMessage() throws {
        let lesson = Self.source("LessonDetailScreen.swift")
        for token in ["Avatar(name: row.name, photoUrl: row.photoUrl, size: 32).accessibilityHidden(true)", "@State private var filter: LessonHistoryFilter = .all", "ForEach(LessonHistoryFilter.allCases) { option in", "ForEach(LessonHistoryFilter.detailLines(row).prefix(1), id: \\.self) { line in", "EPPageHeader(title: \"Lesson history\", back: { dismiss() }, avatar: AnyView(Avatar(name: person, photoUrl: rows.first?.photoUrl, size: 26)), subtitle: subtitle ?? person)", "Text(\"No past lessons match this filter.\")", "Text(\"No past lessons yet.\")"] {
            #expect(lesson.contains(token), "\(token)")
        }
        let invite = Self.source("InviteSheet.swift")
        #expect(invite.contains("rowLabel(row, symbol: \"tennis.racket\")") && !invite.contains("figure.tennis"))
        let book = Self.source("AvailabilityBookScreen.swift")
        #expect(book.contains("sent = InviteSent.make(player: invite.player, kind: request.kind ?? \"private\", slot: slot, zone: open.timezone)") && book.contains("InviteSentScreen(sent: sent, done: { invite?.done() })") && !book.contains("toasts.success(saved.message ?? InviteOptions.pending(invite.player))"))
        let sentScreen = Self.source("InviteSentScreen.swift")
        #expect(sentScreen.contains("EPPageHeader(title: \"Invite sent\"") && !sentScreen.contains("EPScreen(title:") && sentScreen.contains(".accessibilityIdentifier(\"invite.sent.done\")"))
        let provider = Self.source("ProviderScreen.swift")
        let aboutAt = try #require(provider.range(of: "AboutMe.shown(provider.aboutMe)")?.lowerBound)
        let bookAt = try #require(provider.range(of: ".accessibilityIdentifier(\"provider.book\")")?.lowerBound)
        let messageAt = try #require(provider.range(of: ".accessibilityIdentifier(\"provider.message\")")?.lowerBound)
        #expect(aboutAt < bookAt && bookAt < messageAt, "intro, then Book, then Message")
        #expect(!provider.contains(".background(Capsule().fill(EP.green))") && provider.contains("Text(ProviderBookEntry.label)\n                        .font(.subheadline.weight(.semibold))\n                        .foregroundStyle(EP.ink)\n                        .frame(maxWidth: .infinity, minHeight: 44)\n                        .background(Color.white, in: Capsule())"), "Book white with green words, no filled pill (frame 144)")
        #expect(!provider.contains("ToolbarItem"), "no toolbar glass on the visitor band (frame 144)")
        #expect(provider.contains("Button { Task { await message(provider.id) } }") && provider.contains("Text(\"Message\")"), "Message is only Message")
    }

    @Test(.enabled(if: !UX61SuccessorTests.source("ProviderScreen.swift").isEmpty)) func thePublicPackRowsCarryNoCardFeeLine() {
        let provider = Self.source("ProviderScreen.swift")
        #expect(!provider.contains("feeLine"), "frame 52 shows no card-fee line under Buy")
        #expect(provider.contains("VamoFormat.money(pack.priceCents)") && provider.contains("Capsule().stroke(EP.green"), "Sheet 2 mock: Buy is a white outline pill with the fee-free price")
    }

    @Test(.enabled(if: !UX61SuccessorTests.source("ProviderScreen.swift").isEmpty)) func theProviderPageShowsOfferRowsCredentialsAndOpenClasses() {
        let provider = Self.source("ProviderScreen.swift")
        for token in ["cardTitle(\"What \\(first) offers\")", "OfferRates.title(label: price.label, minutes: price.durationMinutes)", ".accessibilityIdentifier(\"provider.offer.\\(price.label)\")", "Text(cert.label)", ".accessibilityIdentifier(\"provider.proof\")", ".accessibilityIdentifier(\"provider.certification\")", ".accessibilityIdentifier(\"provider.fullCalendar\")", ".accessibilityIdentifier(\"provider.openClass.\\(row.offeringId)\")", "\"Safety check completed\""] {
            #expect(provider.contains(token), "\(token)")
        }
    }
}
