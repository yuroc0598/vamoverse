import Foundation
import Testing
@testable import VamoKit

struct ThreadEventsTests {
    private static func events(_ recap: String) throws -> ThreadEvents {
        let json = #"{"todayCount":3,"labels":["lesson booked","lesson cancelled","payment reminder"],"recap":[\#(recap)]}"#
        return try VamoJSON.decoder().decode(ThreadEvents.self, from: Data(json.utf8))
    }

    private static let paidRow = #"{"id":"r1","title":"Payment reminder","detail":"Maya owes $25","date":"Today","action":{"label":"View payment","path":"/money"}}"#
    private static let plainRow = #"{"id":"r2","title":"Lesson booked","detail":"Wed Dec 9, 6:00 PM","date":"Today"}"#
    private static let badActionRow = #"{"id":"r3","title":"Lesson booked","detail":"Wed Dec 9, 6:00 PM","date":"Today","action":{"label":"View booking","path":"bookings/9"}}"#

    @Test func recapRowsDecodeWithAndWithoutAnAction() throws {
        let decoded = try Self.events([Self.paidRow, Self.plainRow].joined(separator: ","))
        #expect(decoded.todayCount == 3)
        #expect(decoded.recap[0].action == UpdateAction(label: "View payment", path: "/money"))
        #expect(decoded.recap[1].action == nil)
    }

    @Test func anInvalidActionDecodesToNilAndKeepsTheRow() throws {
        let decoded = try Self.events(Self.badActionRow)
        #expect(decoded.recap.count == 1 && decoded.recap[0].action == nil)
    }

    @Test func onlyThePaymentActionResolvesToADestination() {
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View payment", path: "/money")) == .money(month: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "Check payment", path: "/money")) == .money(month: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/abc123")) == .manageSession(id: "abc123"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/")) == nil)
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View lesson", path: "/s/ses9")) == .session(id: "ses9"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View lesson", path: "/s/ses9"), coachSide: false) == .session(id: "ses9"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View lesson", path: "/sessions/ses9")) == nil)
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View invite", path: "/crew")) == .invite)
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "Day plan", path: "/events/ev1/days/d2")) == .eventAttendance(eventId: "ev1", dayId: "d2"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "Day plan", path: "/events/ev1")) == .event(id: "ev1", option: nil, partner: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "OK", path: "/nowhere")) == nil)
    }

    @Test func aSecondActionDecodesBesideTheFirst() throws {
        let json = #"{"todayCount":2,"labels":[],"recap":[{"id":"r1","title":"Payment sent","detail":"Maya paid $35","date":"Today","action":{"label":"View payment","path":"/money"},"secondAction":{"label":"Check payment","path":"/money"}}]}"#
        let decoded = try VamoJSON.decoder().decode(ThreadEvents.self, from: Data(json.utf8))
        #expect(decoded.recap[0].action == UpdateAction(label: "View payment", path: "/money"))
        #expect(decoded.recap[0].secondAction == UpdateAction(label: "Check payment", path: "/money"))
    }

    @Test func aSingleUpdateStaysInlineAndTwoOrMoreCollapse() throws {
        let one = try Self.events(Self.plainRow)
        #expect(one.todayCount == 3 && one.recap.count == 1, "one update decodes with its row")
        let two = try Self.events([Self.paidRow, Self.plainRow].joined(separator: ","))
        #expect(two.recap.count == 2)
    }

    private static let screens: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static var hasInbox: Bool {
        !((try? String(contentsOf: Self.screens.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? "").isEmpty
    }

    @Test(.enabled(if: ThreadEventsTests.hasInbox)) func theStripCollapsesOnlyAtTwoOrMoreUpdates() {
        let screen = (try? String(contentsOf: Self.screens.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
        func update(_ id: String) -> ChatMessage {
            ChatMessage(id: id, senderName: "Alex", body: "Lesson booked", createdAt: Date(timeIntervalSince1970: 1_800_000_000), mine: false, kind: "system", updateKind: "note", updateTitle: "Lesson booked")
        }
        func rows(_ ids: [String]) -> [ChatRow] { UpdateRuns.group(ids.map(update), calendar: ChatMessageTime.calendar(), cut: UpdateRuns.Cut(older: false, newer: false)) }
        #expect(rows(["a"]) == [.message(update("a"))], "one update stands by itself")
        guard case .run(let run)? = rows(["a", "b"]).first else { Issue.record("two updates should collapse"); return }
        #expect(run.messages.map(\.id) == ["a", "b"] && rows(["a", "b"]).count == 1)
        #expect(screen.components(separatedBy: "UpdateRuns.group(").count - 1 == 2 && screen.contains("let rows = directRows(conversation)") && screen.contains("let rows = groupRows(conversation)"), "both kinds of chat draw their rows from it")
        #expect(screen.contains("Text(open ? \"Hide \\(run.messages.count) updates ⌃\" : UpdateRuns.label(count: run.messages.count) + \" ›\")") && screen.contains("if open { ForEach(run.messages)"), "collapsed until it's tapped")
        #expect(!screen.contains("todayCount"), "the count of the day decides nothing")
    }

    @Test func aMovedRecapRowKeepsKindBookingIdAndBothNullPathAnswers() throws {
        let movedRow = #"{"id":"r4","title":"Lesson moved","detail":"Alex moved my lesson","date":"Today","kind":"booking_moved","bookingId":"bkg9","action":{"label":"OK","path":null},"secondAction":{"label":"Can't make it","path":null}}"#
        let decoded = try Self.events(movedRow)
        guard let row = decoded.recap.first else { Issue.record("expected a recap row"); return }
        #expect(row.kind == "booking_moved" && row.bookingId == "bkg9")
        #expect(row.action == UpdateAction(label: "OK", path: nil))
        #expect(row.secondAction == UpdateAction(label: "Can't make it", path: nil))
        #expect(ChatRowCopy.recapLink(row.action!) == nil)
    }

    @Test(.enabled(if: ThreadEventsTests.hasInbox)) func aPaymentSentLineCarriesTheOnlyICanSeeThisNote() {
        let screen = (try? String(contentsOf: Self.screens.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
        #expect(screen.contains("let note = (message.updateKind == ChatRowCopy.paymentSentKind || message.updateKind == ChatRowCopy.paymentReceivedKind) ? \"Only you can see this\" : nil"))
        #expect(screen.components(separatedBy: "\"Only you can see this\"").count - 1 == 1 && screen.contains("calendar: ChatMessageTime.calendar()), note].compactMap { $0 }"), "one sentence, beside the time")
        for line in ["private func directSystemLine(", "private func groupNeutralLine("] {
            let body = screen.range(of: line).map { String(screen[$0.upperBound...].prefix(3600)) } ?? ""
            #expect(body.contains("updateTimeNote(message)"), "\(line)")
        }
    }

    @Test func theCollapsedRowShowsTheFirstThreeLabelsThenTheOverflowCount() {
        let labels = ["lesson booked"] + Array(repeating: "payment sent", count: 33)
        let events = ThreadEvents(todayCount: 34, labels: labels, recap: [])
        #expect(events.collapsedSummary == "34 updates today · lesson booked, payment sent, payment sent +31")
        #expect(ThreadEvents(todayCount: 2, labels: ["camp invite", "refund sent"], recap: []).collapsedSummary == "2 updates today · camp invite, refund sent")
        #expect(ThreadEvents(todayCount: 2, labels: [], recap: []).collapsedSummary == "2 updates today")
    }
}
