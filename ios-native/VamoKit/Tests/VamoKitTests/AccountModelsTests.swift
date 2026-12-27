import Foundation
import Testing
@testable import VamoKit

struct AccountModelsTests {
    private func json(_ value: some Encodable) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(value)) as? [String: Any] ?? [:]
    }

    @Test func levelSendsEveryKeyAndDropsTheTierOnceThereIsARating() throws {
        let tierOnly = try json(LevelInput(tier: "intermediate"))
        #expect(tierOnly["tier"] as? String == "intermediate")
        #expect(tierOnly.keys.sorted() == ["ntrp", "tier", "utrDoubles", "utrProfileId", "utrSingles", "wtn"])
        #expect(tierOnly["ntrp"] is NSNull)

        let rated = try json(LevelInput(ntrp: 3.5, tier: "intermediate"))
        #expect(rated["ntrp"] as? Double == 3.5)
        #expect(rated["tier"] is NSNull)
        #expect(LevelInput().isEmpty && !LevelInput(wtn: 20).isEmpty && LevelInput(wtn: 20).hasRating)
    }

    @Test func accountGatesStayOpenWhenTheServerDoesNotSendThem() throws {
        let old = #"{"userId":"u1","email":"m@x","phone":null,"displayName":"Maya","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1","providerId":null}"#
        let account = try VamoJSON.decoder().decode(Account.self, from: Data(old.utf8))
        #expect(!account.mustVerifyPhone && !account.mustSetLevel && account.next == nil)

        let gated = old.replacingOccurrences(of: #""providerId":null"#, with: #""providerId":null,"phoneVerified":false,"needsRatingOrTier":true,"canSkipLevel":false,"next":"setPassword""#)
        let locked = try VamoJSON.decoder().decode(Account.self, from: Data(gated.utf8))
        #expect(locked.mustVerifyPhone && locked.mustSetLevel && locked.next == "setPassword" && locked.canSkipLevel == false)
    }

    @Test func theLevelGateStaysOpenWhileTheSetupIsOpen() throws {
        let base = #"{"userId":"u1","email":null,"phone":null,"displayName":"Skip","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1","providerId":null,"needsRatingOrTier":true}"#
        let open = try VamoJSON.decoder().decode(Account.self, from: Data(base.replacingOccurrences(of: #""providerId":null"#, with: #""providerId":null,"setupOpen":true"#).utf8))
        #expect(!open.mustSetLevel && open.setupOpen == true)
        let closed = try VamoJSON.decoder().decode(Account.self, from: Data(base.replacingOccurrences(of: #""providerId":null"#, with: #""providerId":null,"setupOpen":false"#).utf8))
        #expect(closed.mustSetLevel)
        let old = try VamoJSON.decoder().decode(Account.self, from: Data(base.utf8))
        #expect(old.mustSetLevel && old.setupOpen == nil)
        let leveled = try VamoJSON.decoder().decode(Account.self, from: Data(base.replacingOccurrences(of: #""needsRatingOrTier":true"#, with: #""needsRatingOrTier":false,"setupOpen":true"#).utf8))
        #expect(!leveled.mustSetLevel)
    }

    @Test func decodesThePhoneCodeAnswer() throws {
        let body = #"{"phone":"+14155550100","expiresAt":"2026-11-25T20:10:00.000Z","resendAt":"2026-11-25T20:00:30.000Z","attemptsLeft":5}"#
        let sent = try VamoJSON.decoder().decode(PhoneCodeSent.self, from: Data(body.utf8))
        #expect(sent.phone == "+14155550100" && sent.attemptsLeft == 5)
        #expect(sent.resendAt.timeIntervalSince(sent.expiresAt) == -570)
    }
}

struct MoneyMonthTests {
    @Test func monthLabelsAndPickerRange() {
        #expect(VamoFormat.monthLabel("2026-11") == "November 2026")
        #expect(VamoFormat.monthLabel("bad") == "bad")
        #expect(VamoFormat.months(from: "2026-02", backTo: "2025-11") == ["2026-02", "2026-01", "2025-12", "2025-11"])
        #expect(VamoFormat.months(from: "2026-02", backTo: nil, limit: 3) == ["2026-02", "2026-01", "2025-12"])
        let instant = VamoJSON.parseDate("2026-11-01T05:00:00.000Z")!
        #expect(VamoFormat.currentMonth(timeZone: "America/Los_Angeles", now: instant) == "2026-10")
        #expect(VamoFormat.currentMonth(timeZone: "UTC", now: instant) == "2026-11")
    }
}
