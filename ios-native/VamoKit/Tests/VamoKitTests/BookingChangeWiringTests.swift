import Foundation
import Testing
@testable import VamoKit

struct BookingChangeWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("BookingScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test func theChangeCommandsAreUsedOnlyByTheClearedSurfaces() throws {
        try #require(Self.appSources != nil)
        var users: [String: [String]] = [:]
        for token in ["acceptLessonChange", "declineLessonChange", "answerBookingMove", "answerCoachMoveRequest", "previewCoachMove"] {
            for (name, text) in Self.allSources() where text.contains(".\(token),") || text.contains(".\(token)") { users[token, default: []].append(name) }
        }
        #expect(Set(users["acceptLessonChange"] ?? []) == ["BookingScreen.swift", "InboxScreens.swift"])

        #expect(Set(users["declineLessonChange"] ?? []) == ["BookingScreen.swift", "InboxScreens.swift"])
        #expect(users["answerBookingMove"] == ["BookingScreen.swift"])
        #expect(Set(users["answerCoachMoveRequest"] ?? []) == ["CoachMovePanel.swift", "MoveCardViews.swift"])
        #expect(users["previewCoachMove"] == ["CoachMoveSheet.swift"])
    }

    @Test func theBookingPanelAnswersThePendingChangeAndConfirmsTheDecline() throws {
        try #require(Self.appSources != nil)
        let booking = Self.source("BookingScreen.swift")
        #expect(booking.contains("booking.changeAccept") && booking.contains("booking.changeDecline"))
        #expect(booking.contains("title: BookingChangeCopy.declineTitle") && booking.contains("message: declineDialogMessage") && booking.contains("cardId: \"booking.changeDecline.card\""), "the dialog is Decline-change with child/slot/court/previously/consequence, not Cancel-lesson")
        #expect(booking.contains("booking.changeAccepted"), "an accepted change reads back on the booking")
        #expect(booking.contains("if change.isPending && booking.isOpen"), "the card retires with the booking: a decline leaves change pending server-side")
        #expect(booking.contains("justDeclined") && booking.contains("booking.changeDeclined"), "the declined learner reads Declined, siblings untouched")
        #expect(booking.contains("askText: detail.moveAsk?.text") && booking.contains("booking.changeAskText"), "the panel reads the ask text carrying old+new times, not the date-only fallback")
    }

    @Test func theThreadDeclineConfirmsAndTheCoachSeesEveryReply() throws {
        try #require(Self.appSources != nil)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("session.api.run(.acceptLessonChange") && inbox.contains("runDeclineChange") && inbox.contains("confirmingChangeDecline = true"))
        #expect(!inbox.contains("bookingsMoveAnswer"), "moved posts no longer answer through the unpinned path")
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("CoachMovePanel(card: card"))
        #expect(manage.contains("roster.changeReply"), "each roster row carries its own reply")
        let panel = Self.source("CoachMovePanel.swift")
        #expect(panel.contains("ForEach(live.players)") && panel.contains("MoveCoachCopy.answerWord(player.answer)"), "the coach sees every reply")
    }

    @Test func theAnswerIsAPlainLineInDirectChatsAndAbsentFromGroups() throws {
        try #require(Self.appSources != nil)
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("conversation.messages.filter { $0.updateKind != ChatRowCopy.changeAnswerKind }"), "groups show only the request card")
        #expect(inbox.components(separatedBy: "message.moveCard != nil, message.updateKind != ChatRowCopy.changeAnswerKind").count - 1 == 2, "both direct branches route answers to the system line")
    }

    @Test(.enabled(if: BookingChangeWiringTests.appSources != nil)) func todoCantMakeItOpensTheQuestionSheetOverTheWholeScreen() {
        let views = Self.source("MoveCardViews.swift")
        #expect(views.contains("MoveCantQuestionView(card: current, token: nil"), "to-do opens the sheet with the row card")
        #expect(views.contains(".fullScreenCover(isPresented: $showCant)"), "the sheet gets the whole screen")
        #expect(views.components(separatedBy: "MoveCantQuestionView(card: current, token: nil").count - 1 == 2, "chat opens the same sheet")
    }
}
