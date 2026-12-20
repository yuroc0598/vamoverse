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

    @Test func theChangeCommandsAreUsedOnlyByTheClearedSurfaces() {
        guard Self.appSources != nil else { return }
        var users: [String: [String]] = [:]
        for token in ["bookingsGetChange", "bookingsAcceptChange", "bookingsDeclineChange", "sessionsGetChange", "sessionsRosterChanges"] {
            for (name, text) in Self.allSources() where text.contains(".\(token)") { users[token, default: []].append(name) }
        }
        #expect(users["bookingsGetChange"] == ["BookingScreen.swift"])
        #expect(Set(users["bookingsAcceptChange"] ?? []) == ["BookingScreen.swift", "InboxScreens.swift"])
        #expect(Set(users["bookingsDeclineChange"] ?? []) == ["BookingScreen.swift", "InboxScreens.swift"])
        #expect(users["sessionsGetChange"] == ["ManageSessionScreen.swift"])
        #expect(users["sessionsRosterChanges"] == ["ManageSessionScreen.swift"])
    }

    @Test func theBookingPanelAnswersThePendingChangeAndConfirmsTheDecline() {
        guard Self.appSources != nil else { return }
        let booking = Self.source("BookingScreen.swift")
        #expect(booking.contains("booking.changeAccept") && booking.contains("booking.changeDecline"))
        #expect(booking.contains("booking.changeDeclineDialog") && booking.contains("BookingChangeCopy.declineTitle") && booking.contains("Text(declineDialogMessage)"), "the dialog is Decline-change with child/slot/court/previously/consequence, not Cancel-lesson")
        #expect(booking.contains("booking.changeAccepted"), "an accepted change reads back on the booking")
        #expect(booking.contains("if change.isPending && booking.isOpen"), "the card retires with the booking: a decline leaves change pending server-side")
        #expect(booking.contains("justDeclined") && booking.contains("booking.changeDeclined"), "the declined learner reads Declined, siblings untouched")
        #expect(booking.contains("askText: detail.moveAsk?.text") && booking.contains("booking.changeAskText"), "the panel reads the ask text carrying old+new times, not the date-only fallback")
    }

    @Test func theThreadDeclineConfirmsAndTheCoachSeesEveryReply() {
        guard Self.appSources != nil else { return }
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("bookingsAcceptChange") && inbox.contains("runDeclineChange"))
        #expect(!inbox.contains("bookingsMoveAnswer"), "moved posts no longer answer through the unpinned path")
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("manage.changeSummary") && manage.contains("BookingChangeCopy.responses"))
        #expect(manage.contains("roster.changeReply"), "each roster row carries its own reply")
    }
}
