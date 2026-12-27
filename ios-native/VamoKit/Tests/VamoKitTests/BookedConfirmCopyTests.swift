import Foundation
import Testing
@testable import VamoKit

struct BookedConfirmCopyTests {
    @Test func bookedLinesMatchTheWeb() {
        #expect(BookedConfirmCopy.bookedHead(kids: [], isSelf: true, coach: "Alex", isClass: true) == "You’re booked. Alex was told. You’re in its group chat.")
        #expect(BookedConfirmCopy.bookedHead(kids: ["Kai"], isSelf: false, coach: "Alex", isClass: true) == "Kai’s booked. Alex was told. Kai is in its group chat.")
        #expect(BookedConfirmCopy.bookedHead(kids: ["Noah", "Leo"], isSelf: false, coach: "Alex", isClass: true) == "Noah and Leo are booked. Alex was told. Noah and Leo are in its group chat.")
        #expect(BookedConfirmCopy.bookedHead(kids: [], isSelf: true, coach: "Alex", isClass: false) == "You’re booked. Alex was told.")
        #expect(BookedConfirmCopy.bookedHead(kids: ["Maya"], isSelf: false, coach: "Alex", isClass: false) == "Maya’s booked. Alex was told.")
        #expect(BookedConfirmCopy.prepaidUsedLine(left: 5) == "1 prepaid lesson used · 5 left.")
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("BookingScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) throws -> String {
        let root = try #require(appSources)
        return try String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)
    }

    @Test(.enabled(if: BookedConfirmCopyTests.appSources != nil)) func everyFreshBookingWayRecordsJustBooked() throws {
        let session = try Self.source("SessionScreen.swift")
        #expect(session.contains("navigator.recordJustBooked(JustBooked(prepaidUsed: creditPays, reported: result.reported != nil)"), "class once records before the page opens")
        #expect(session.contains("navigator.recordJustBooked(JustBooked(prepaidUsed: false, reported: result.reported != nil)"), "class every week records before the page opens")
        let avail = try Self.source("AvailabilityBookScreen.swift")
        #expect(avail.contains("reported: result.reported != nil)"), "open time records with the server report only")
        #expect(!avail.contains("reported: result.reported != nil ||"), "no method implies a report")
        let booking = try Self.source("BookingScreen.swift")
        #expect(!booking.contains("JustBooked(reported: chosen?.method"), "accepting without sending reports nothing")
    }

    @Test(.enabled(if: BookedConfirmCopyTests.appSources != nil)) func theBookedBoxShowsTheServersClaimLine() throws {
        let booking = try Self.source("BookingScreen.swift")
        #expect(booking.contains("if info.reported, let claim = claimLabel {"))
        #expect(!booking.contains("sentWaitingLine"))
    }
}
