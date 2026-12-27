import Foundation
import Testing
@testable import VamoKit

struct FamilyAskCopyTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FamilyAskSheet.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private func dt(_ iso: String) -> Date {
        ISO8601DateFormatter().date(from: iso)!
    }

    @Test func leadAndTitlesMatchTheWeb() {
        #expect(FamilyAskCopy.rescheduleLead(coach: "Alex") == "Pick one of Alex’s open times, or keep the time and ask for another place. Alex has to accept first.")
        #expect(FamilyAskCopy.askSheetTitle(coach: "Alex", placeOnly: false, hitting: false) == "Ask Alex to move this lesson")
        #expect(FamilyAskCopy.askSheetTitle(coach: "Alex", placeOnly: true, hitting: false) == "Ask Alex to change the place of this lesson")
        #expect(FamilyAskCopy.askSheetTitle(coach: "Alex", placeOnly: false, hitting: true) == "Ask Alex to move this session")
        #expect(FamilyAskCopy.askCurrentCounts(placeOnly: false) == "Until then the current time counts. Both times stay on the calendar as waiting.")
        #expect(FamilyAskCopy.askCurrentCounts(placeOnly: true) == "Until then the current place counts.")
        #expect(FamilyAskCopy.askSentLine(coach: "Alex") == "Sent. Waiting for Alex.")
        #expect(FamilyAskCopy.ownWaitingHeading(coach: "Alex") == "Waiting for Alex")
        #expect(FamilyAskCopy.changeBanner(askedFor: "Central Park Courts") == "You asked for Central Park Courts. A new request replaces it.")
        #expect(FamilyAskCopy.keptOwnLine(oldAt: "Tue, Dec 1 at 6 PM", coach: "Alex") == "Kept Tue, Dec 1 at 6 PM. Alex is told.")
        #expect(FamilyAskCopy.chooseReason == "Choose a reason first.")
        #expect(FamilyAskCopy.changedNotice == "The request changed. Check it again.")
    }

    @Test func termsLineNamesTheFreeCancelDay() {
        let zone = "America/Los_Angeles"
        let now = dt("2026-11-30T10:00:00-08:00")
        let untilToday = dt("2026-11-30T18:00:00-08:00")
        #expect(FamilyAskCopy.askTermsLine(coach: "Alex", freeCancelUntil: untilToday, timeZone: zone, chargeCents: 9300, chargedAtOnce: false, now: now) == "If Alex accepts: free to cancel until today 6 PM. $93 is charged to your card then.")
        #expect(FamilyAskCopy.askTermsLine(coach: "Alex", freeCancelUntil: untilToday, timeZone: zone, chargeCents: nil, chargedAtOnce: false, now: now) == "If Alex accepts: free to cancel until today 6 PM.")
        #expect(FamilyAskCopy.askTermsLine(coach: "Alex", freeCancelUntil: untilToday, timeZone: zone, chargeCents: 9300, chargedAtOnce: true, now: now) == "If Alex accepts: too late to cancel for free. $93 is charged to your card right away.")
    }

    @Test func declineLineFollowsIfDeclined() {
        #expect(FamilyAskCopy.ownDeclineLine(coach: "Alex", noun: "lesson", oldAt: "Wed, Dec 2 · 3–4 PM", ifDeclined: "keep") == "If Alex declines, the lesson stays at Wed, Dec 2 · 3–4 PM.")
        #expect(FamilyAskCopy.ownDeclineLine(coach: "Alex", noun: "lesson", oldAt: "Wed, Dec 2 · 3–4 PM", ifDeclined: "cancel") == "If Alex declines, the lesson is cancelled. You won’t be charged. Anything already paid is refunded.")
    }

    @Test func dayFormsMatchTheWeb() {
        let zone = "America/Los_Angeles"
        let now = dt("2026-11-30T10:00:00-08:00")
        #expect(FamilyAskCopy.atText(dt("2026-12-01T18:00:00-08:00"), timeZone: zone) == "Tue, Dec 1 at 6 PM")
        #expect(FamilyAskCopy.shortText(dt("2026-12-01T18:00:00-08:00"), timeZone: zone) == "Tue 6 PM")
        #expect(FamilyAskCopy.spanText(start: dt("2026-12-02T15:00:00-08:00"), end: dt("2026-12-02T16:00:00-08:00"), timeZone: zone) == "Wed, Dec 2 · 3–4 PM")
        #expect(FamilyAskCopy.ruleDayUntil(dt("2026-11-30T18:00:00-08:00"), timeZone: zone, now: now) == "today 6 PM")
        #expect(FamilyAskCopy.ruleDayUntil(dt("2026-12-01T18:00:00-08:00"), timeZone: zone, now: now) == "Tue 6 PM")
        #expect(FamilyAskCopy.ruleDayUntil(dt("2026-12-09T16:00:00-08:00"), timeZone: zone, now: now) == "Wed, Dec 9 at 4 PM")
    }

    @Test func removeMessageWithNone() {
        #expect(FamilyAskCopy.removeMessage(first: "Ava", openRequests: []) == "Ava is deleted from your account. Coaches keep their record of past lessons.")
    }

    @Test func removeMessageWithOne() {
        let one = [FamilyOpenRequest(coachName: "Alex", providerId: "pro_1")]
        #expect(FamilyAskCopy.removeMessage(first: "Ava", openRequests: one) == "Ava is deleted from your account. Coaches keep their record of past lessons. The open request to Alex ends, too.")
    }

    @Test func removeMessageWithSeveral() {
        let three = [FamilyOpenRequest(coachName: "Alex", providerId: "pro_1"), FamilyOpenRequest(coachName: "Bo", providerId: "pro_2"), FamilyOpenRequest(coachName: "Cy", providerId: "pro_3")]
        #expect(FamilyAskCopy.removeMessage(first: "Ava", openRequests: three) == "Ava is deleted from your account. Coaches keep their record of past lessons. 3 open requests end, too.")
    }

    @Test func aSecondChildWithTheSameFirstNameIsRefusedHoweverItIsTyped() {
        #expect(FamilyAskCopy.nameTaken("Finn", by: ["Ivy", "Finn"]) == "You already have a child called Finn. Use a nickname.")
        #expect(FamilyAskCopy.nameTaken("  finn ", by: ["Finn Chen"]) == "You already have a child called finn. Use a nickname.")
        #expect(FamilyAskCopy.nameTaken("FINN\u{00a0}Chen", by: ["finn"]) == "You already have a child called FINN. Use a nickname.")
        for other in ["Fin", "Finnley", "Ivy Finn", "Finn-Leo", "", "   "] { #expect(FamilyAskCopy.nameTaken(other, by: ["Finn", "Hal", ""]) == nil, "\(other)") }
        #expect(FamilyAskCopy.nameTaken("Finn", by: []) == nil)
    }

    @Test func removeMessageWithoutTheField() throws {
        let junior = try JSONDecoder().decode(Player.self, from: Data(#"{"id": "ply_1", "displayName": "Ava", "guardianUserId": "usr_1"}"#.utf8))
        #expect(junior.openRequests == nil)
        #expect(FamilyAskCopy.removeMessage(first: "Ava", openRequests: junior.openRequests) == "Ava is deleted from your account. Coaches keep their record of past lessons.")
    }

    @Test func chargedAtOnceNamesThePlannedAmount() {
        #expect(FamilyAskCopy.askTermsLine(coach: "Alex", freeCancelUntil: nil, timeZone: "America/Los_Angeles", chargeCents: 6211, chargedAtOnce: true) == "If Alex accepts: too late to cancel for free. $62.11 is charged to your card right away.")
    }

    @Test(.enabled(if: FamilyAskCopyTests.appSources != nil)) func theSheetShowsAChargeOnlyWhenTheServerPlansOne() {
        let booking = Self.source("BookingScreen.swift")
        #expect(booking.contains("chargeCents: detail.plannedCharge?.totalCents ?? detail.payByCard?.totalCents"))
        let sheet = Self.source("FamilyAskSheet.swift")
        #expect(sheet.contains("let charge = (picked.chargeAt != nil || picked.chargedAtOnce) ? chargeCents : nil"))
        #expect(sheet.contains("let charge = current?.current?.chargeAt != nil ? chargeCents : nil"))
        #expect(!sheet.contains("chargeCents: chargeCents, chargedAtOnce:"))
    }
}
