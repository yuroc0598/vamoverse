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
        let decoded = try Self.events([paidRow, plainRow].joined(separator: ","))
        #expect(decoded.todayCount == 3)
        #expect(decoded.recap[0].action == UpdateAction(label: "View payment", path: "/money"))
        #expect(decoded.recap[1].action == nil)
    }

    @Test func anInvalidActionDecodesToNilAndKeepsTheRow() throws {
        let decoded = try Self.events(badActionRow)
        #expect(decoded.recap.count == 1 && decoded.recap[0].action == nil)
    }

    @Test func onlyThePaymentActionResolvesToADestination() {
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View payment", path: "/money")) == .money(month: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "Check payment", path: "/money")) == .money(month: nil))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/abc123")) == .manageSession(id: "abc123"))
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/sessions/")) == nil)
        #expect(ChatRowCopy.recapLink(UpdateAction(label: "View booking", path: "/bookings/9")) == nil)
    }

    @Test func aSingleUpdateStaysInlineAndTwoOrMoreCollapse() throws {
        let one = try Self.events(Self.plainRow)
        #expect(one.todayCount == 3 - 2 && one.recap.count == 1, "one update decodes with its row")
        let two = try Self.events([Self.paidRow, Self.plainRow].joined(separator: ","))
        #expect(two.recap.count == 2)
    }

    private static let screens: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    @Test func theStripCollapsesOnlyAtTwoOrMoreUpdates() {
        let screen = (try? String(contentsOf: Self.screens.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
        #expect(screen.components(separatedBy: "events.todayCount >= 2").count == 3, "both strip gates collapse at two or more")
        #expect(!screen.contains("todayCount > 0"), "no zero-gate remains")
    }

    @Test func aPaymentSentLineCarriesTheOnlyICanSeeThisNote() {
        let screen = (try? String(contentsOf: Self.screens.appendingPathComponent("InboxScreens.swift"), encoding: .utf8)) ?? ""
        #expect(screen.contains("if message.updateKind == ChatRowCopy.paymentSentKind || message.updateKind == ChatRowCopy.paymentReceivedKind {"))
        #expect(screen.contains("Text(\"Only I can see this\")"))
    }
}
