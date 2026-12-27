import Foundation
import Testing
@testable import VamoKit

struct NotifyTierTests {
    private static func decode<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws -> T {
        try VamoJSON.decoder().decode(type, from: JSONSerialization.data(withJSONObject: object))
    }

    private static func encoded<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    private static func membersFixture(edit: (inout [String: Any]) -> Void = { _ in }) throws -> GroupMembership {
        let fixture = try #require(FixtureTests.fixtures.first { $0.file == "messages.members.player.group.json" })
        var data = try #require(try JSONSerialization.jsonObject(with: fixture.data) as? [String: Any])
        edit(&data)
        return try VamoJSON.decoder().decode(GroupMembership.self, from: JSONSerialization.data(withJSONObject: data))
    }

    @Test func everyServerTierDecodesWithItsMutedFlagAndTheMuteExpiry() throws {
        for (raw, tier) in [("all", NotifyTier.all), ("mentions", .mentions), ("updates", .updates), ("mute", .mute)] {
            let setting = try Self.decode(NotifySetting.self, ["notifyTier": raw, "muted": raw == "mute", "muteUntil": NSNull()])
            #expect(setting.tier == tier && setting.muted == (raw == "mute") && setting.muteUntil == nil, "\(raw)")
        }
        let timed = try Self.decode(NotifySetting.self, ["notifyTier": "mute", "muted": true, "muteUntil": "2026-12-03T19:00:00.000Z"])
        #expect(timed.tier == .mute && timed.muted && timed.muteUntil != nil)
    }

    @Test func anUnknownTierOrAMissingTierOrMutedFlagIsAnErrorForTheNotifyResultAndNeverGuessed() {
        #expect(throws: (any Error).self) { try Self.decode(NotifySetting.self, ["notifyTier": "digest", "muted": false]) }
        #expect(throws: (any Error).self) { try Self.decode(NotifySetting.self, ["muted": false]) }
        #expect(throws: (any Error).self) { try Self.decode(NotifySetting.self, ["notifyTier": "all"]) }
    }

    @Test func theRecordedMembersBytesStillDecodeAndCarryNoSettingSoTheTierControlsStayHidden() throws {
        let value = try Self.membersFixture()
        #expect(value.notify == nil && value.muted != nil)
        #expect(!NotifyOptions.available(oneToOne: false, setting: value.notify))
    }

    @Test func aMembersReadWithTheServerSettingExposesItAndKeepsEveryOtherField() throws {
        let base = try Self.membersFixture()
        let value = try Self.membersFixture { $0["notifyTier"] = "mentions"; $0["muted"] = false; $0["muteUntil"] = NSNull() }
        #expect(value.notify == NotifySetting(tier: .mentions, muted: false, muteUntil: nil))
        #expect(value.showName == base.showName && value.canLeave == base.canLeave && value.leaveReason == base.leaveReason)
        #expect(NotifyOptions.available(oneToOne: false, setting: value.notify))
        #expect(!NotifyOptions.available(oneToOne: true, setting: value.notify))
    }

    @Test func anUnknownTierInAMembersReadIsNoSettingAndNeverFailsTheMembershipOrBecomesAnEmptyChoice() throws {
        let base = try Self.membersFixture()
        let value = try Self.membersFixture { $0["notifyTier"] = "digest"; $0["muted"] = true }
        #expect(value.notify == nil && value.muted == true)
        #expect(value.showName == base.showName && value.canLeave == base.canLeave)
    }

    @Test func theRequestCarriesEitherATierOrAMuteDurationAndNeverBothUsingOnlyContractedValues() throws {
        for level in NotifyLevel.allCases {
            let body = try Self.encoded(NotifyInput(threadId: "t", choice: .level(level)))
            #expect(Set(body.keys) == ["threadId", "tier"] && body["tier"] as? String == level.rawValue)
        }
        let expected: [(MuteFor, String)] = [(.oneHour, "1h"), (.eightHours, "8h"), (.oneWeek, "1w"), (.always, "always")]
        for (duration, raw) in expected {
            let body = try Self.encoded(NotifyInput(threadId: "t", choice: .mute(duration)))
            #expect(Set(body.keys) == ["threadId", "mute"] && body["mute"] as? String == raw)
        }
        #expect(MuteFor.allCases.count == 4 && NotifyLevel.allCases.map(\.rawValue) == ["all", "mentions", "updates"])
        #expect(Call<NotifyInput, NotifySetting>.updateThreadNotifications.operation.name == "updateThreadNotifications")
    }

    @Test func theTierRowsUseTheFrozenR4LabelsAndMarkTheCurrentTierIncludingMute() {
        let mentions = NotifyOptions.tierRows(NotifySetting(tier: .mentions, muted: false))
        #expect(mentions.map(\.label) == ["All", "Only @mentions", "Updates only", "Mute"])
        #expect(mentions.map(\.selected) == [false, true, false, false])
        #expect(mentions.map(\.choice) == [.level(.all), .level(.mentions), .level(.updates), nil])
        let muted = NotifyOptions.tierRows(NotifySetting(tier: .mute, muted: true, muteUntil: nil))
        #expect(muted.map(\.selected) == [false, false, false, true])
        let all = NotifyOptions.tierRows(NotifySetting(tier: .all, muted: false))
        #expect(all.map(\.selected) == [true, false, false, false])
        #expect(all.map(\.detail) == ["Every message in this group.", "Only messages that tag you.", "Only announcements and schedule changes.", nil])
    }

    @Test func theMuteRowsUseTheFrozenR4DurationsInOrderAndEachMapsToItsContractedValue() {
        let rows = NotifyOptions.muteRows()
        #expect(rows.map(\.label) == ["1 hour", "8 hours", "1 week", "Always"])
        #expect(rows.map(\.choice) == [.mute(.oneHour), .mute(.eightHours), .mute(.oneWeek), .mute(.always)])
        #expect(rows.allSatisfy { $0.detail == "Nothing from this chat." })
        #expect(NotifyCopy.title == "Notifications" && NotifyCopy.saved == "Saved." && NotifyCopy.mute == "Mute")
        #expect(NotifyCopy.bookingsNote == "Your own bookings still follow your main notification settings.")
    }

    @Test func theServerResultIsAuthoritativeAndAnOlderOrSupersededReadNeverOverwritesIt() {
        var state = NotifyState()
        let old = state.begin()
        let newer = state.begin()
        #expect(!state.allows(old) && state.allows(newer))
        let newestApplied = state.read(NotifySetting(tier: .all, muted: false), token: newer)
        #expect(newestApplied)
        let oldApplied = state.read(NotifySetting(tier: .updates, muted: false), token: old)
        #expect(!oldApplied)
        #expect(state.value?.tier == .all)
        let inFlight = state.begin()
        state.applied(NotifySetting(tier: .mute, muted: true, muteUntil: nil))
        let undone = state.read(NotifySetting(tier: .all, muted: false), token: inFlight)
        #expect(!undone, "a read started before the write landed must not undo it")
        #expect(state.value?.tier == .mute && state.value?.muted == true)
        state.reset()
        #expect(state.value == nil && !state.allows(inFlight))
    }

    @Test func theLegacyMutedFlagFollowsTheServerSettingSoTheOldToggleStaysConsistent() {
        #expect(NotifyOptions.mutedFlag(after: NotifySetting(tier: .mute, muted: true)))
        #expect(!NotifyOptions.mutedFlag(after: NotifySetting(tier: .updates, muted: false)))
    }

    @Test func theChosenMuteDurationDecodesAndAnUnknownOrMissingOneIsNoDurationNeverAGuess() throws {
        for (raw, choice) in [("1h", MuteFor.oneHour), ("8h", .eightHours), ("1w", .oneWeek), ("always", .always)] {
            let setting = try Self.decode(NotifySetting.self, ["notifyTier": "mute", "muted": true, "muteUntil": NSNull(), "muteChoice": raw])
            #expect(setting.muteChoice == choice, "\(raw)")
        }
        let none = try Self.decode(NotifySetting.self, ["notifyTier": "mute", "muted": true])
        let odd = try Self.decode(NotifySetting.self, ["notifyTier": "mute", "muted": true, "muteChoice": "2d"])
        let cleared = try Self.decode(NotifySetting.self, ["notifyTier": "all", "muted": false, "muteChoice": NSNull()])
        #expect(none.muteChoice == nil && odd.muteChoice == nil && cleared.muteChoice == nil)
    }

    @Test func theSettingsSummaryUsesTheStoredDurationAndNeverTheRemainingTime() {
        #expect(NotifyOptions.summary(NotifySetting(tier: .all, muted: false)) == "All")
        #expect(NotifyOptions.summary(NotifySetting(tier: .mentions, muted: false)) == "Only @mentions")
        #expect(NotifyOptions.summary(NotifySetting(tier: .updates, muted: false)) == "Updates only")
        #expect(NotifyOptions.summary(NotifySetting(tier: .mute, muted: true, muteUntil: Date(timeIntervalSince1970: 1_800_000_000), muteChoice: .oneHour)) == "Muted · 1 hour")
        #expect(NotifyOptions.summary(NotifySetting(tier: .mute, muted: true, muteChoice: .eightHours)) == "Muted · 8 hours")
        #expect(NotifyOptions.summary(NotifySetting(tier: .mute, muted: true, muteChoice: .oneWeek)) == "Muted · 1 week")
        #expect(NotifyOptions.summary(NotifySetting(tier: .mute, muted: true, muteChoice: .always)) == "Muted · Always")
        #expect(NotifyOptions.summary(NotifySetting(tier: .mute, muted: true)) == "Muted")
    }

    @Test func theDurationListMarksOnlyTheStoredChoiceAndOnlyWhileMuted() {
        let muted = NotifySetting(tier: .mute, muted: true, muteChoice: .oneWeek)
        #expect(NotifyOptions.muteRows(muted).filter(\.selected).map(\.id) == ["1w"])
        #expect(NotifyOptions.muteRows(NotifySetting(tier: .all, muted: false, muteChoice: .oneWeek)).allSatisfy { !$0.selected })
        #expect(NotifyOptions.muteRows().allSatisfy { !$0.selected })
        #expect(NotifyOptions.muteRows(muted).map(\.label) == ["1 hour", "8 hours", "1 week", "Always"])
    }

    @Test func aThreadReadCarriesTheSettingWhenTheServerSendsOneAndNothingWhenItDoesNot() throws {
        let with = try Self.decode(Conversation.Thread.self, ["id": "cnv_1", "title": "Clinic", "kind": "offering", "notifyTier": "mute", "muted": true, "muteUntil": "2026-12-03T19:00:00.000Z", "muteChoice": "8h"])
        #expect(with.notify?.tier == .mute && with.notify?.muteChoice == .eightHours && with.notify?.muteUntil != nil && with.muted == true)
        let without = try Self.decode(Conversation.Thread.self, ["id": "cnv_1", "title": "Clinic", "kind": "offering", "muted": false])
        #expect(without.notify == nil)
        let unknown = try Self.decode(Conversation.Thread.self, ["id": "cnv_1", "title": "Clinic", "kind": "offering", "notifyTier": "digest", "muted": false])
        #expect(unknown.notify == nil)
    }
}
