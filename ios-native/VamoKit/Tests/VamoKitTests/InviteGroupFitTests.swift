import Foundation
import Testing
@testable import VamoKit

struct InviteGroupFitTests {
    private static func group(_ id: String, eligible: Bool = true, session: String? = "ses_1") -> InviteTargets.Group {
        InviteTargets.Group(offeringId: id, title: "Cardio Tennis", subtitle: "Next · Fri, Dec 4 · 6 PM", nextSessionId: session, nextStartsAt: nil, eligible: eligible)
    }

    private static func targets(groups: [InviteTargets.Group]) -> InviteTargets {
        InviteTargets(
            player: InviteTargets.Player(id: "pl", displayName: "Noah Kim", isChild: true, guardianName: "Dave Kim"),
            private: InviteTargets.Private(available: true, reason: nil, lengthMinutes: 60, priceText: "$90"),
            groups: groups,
            events: [])
    }

    private static func settings(semiCents: Int?) throws -> ProviderSettings {
        let json = """
        {"id":"p","slug":"alex","displayName":"Alex","offersCoaching":true,"offersHitting":false,"timezone":"America/Los_Angeles","cancelWindowHours":24,"lateCancelFeePct":50,"noShowFeePct":100,"listed":true,"chargesEnabled":true,"payoutsEnabled":true,"safetyStatus":"clear","payHow":{"methodChoices":[]}
        \(semiCents.map { ",\"rateSemiPrivateCents\":\($0)" } ?? "")}
        """
        return try VamoJSON.decoder().decode(ProviderSettings.self, from: Data(json.utf8))
    }

    @Test func commonGroupsNeedEligibleWithSessionInEveryKid() {
        let noah = Self.targets(groups: [Self.group("g1"), Self.group("g2"), Self.group("g3", eligible: false)])
        let leo = Self.targets(groups: [Self.group("g1"), Self.group("g2", session: nil)])
        #expect(InviteGroupFit.commonGroups([noah, leo]).map { $0.offeringId } == ["g1"])
    }

    @Test func commonGroupsKeepFirstKidOrderAndNeedNoSingletons() {
        let noah = Self.targets(groups: [Self.group("g2"), Self.group("g1")])
        let leo = Self.targets(groups: [Self.group("g1"), Self.group("g2")])
        #expect(InviteGroupFit.commonGroups([noah, leo]).map { $0.offeringId } == ["g2", "g1"])
        #expect(InviteGroupFit.commonGroups([]).isEmpty)
    }

    @Test func spaceFitsAllPickedKidsExactly() {
        #expect(InviteGroupFit.hasSpace(seatsTaken: 4, capacity: 6, pickedCount: 2))
        #expect(!InviteGroupFit.hasSpace(seatsTaken: 5, capacity: 6, pickedCount: 2))
        #expect(!InviteGroupFit.hasSpace(seatsTaken: 6, capacity: 6, pickedCount: 1))
    }

    @Test func semiPrivateOfferedFollowsTheCoachRate() throws {
        #expect(InviteGroupFit.semiPrivateOffered(settings: try Self.settings(semiCents: 5000)))
        #expect(!InviteGroupFit.semiPrivateOffered(settings: try Self.settings(semiCents: nil)))
    }

    @Test func groupRowsCarryOnlyGroupsWithSessions() {
        let rows = InviteGroupFit.groupRows(groups: [Self.group("g1"), Self.group("g2", session: nil)])
        #expect(rows.map { $0.id } == ["g1"])
        #expect(rows[0].title == "Cardio Tennis" && rows[0].subtitle == "Next · Fri, Dec 4 · 6 PM")
        #expect(rows[0].kind == .group(sessionId: "ses_1"))
    }

    @Test func semiPrivateRowAndCopiesAreExact() {
        let row = InviteGroupFit.semiPrivateRow(sessionId: "ses_9", subtitle: "Next · Sat, Dec 5 · 10 AM")
        #expect(row.id == "semi-private" && row.title == "Group lesson, up to 4 players" && row.kind == .group(sessionId: "ses_9"))
        #expect(InviteGroupFit.multiEmpty == "Nothing to invite them all to yet.")
        #expect(InviteGroupFit.inviteFailure(firstName: "Leo", lessonTitle: "Cardio Tennis").message == "Couldn't invite Leo to Cardio Tennis.")
    }

    @Test func singleKidRowsStillOfferPrivate() {
        let rows = InviteOptions.rows(Self.targets(groups: [Self.group("g1")]))
        #expect(rows.map { $0.title } == ["Private lesson", "Cardio Tennis"])
    }

    @Test func pickerRowLabelNamesTheCheckbox() {
        #expect(InviteGroupFit.pickerRowLabel(name: "Noah Kim") == "Noah Kim, checkbox")
    }

    @Test func semiEntryPicksTheSemiPrivateGroupWithSession() {
        let semi = InviteTargets.Group(offeringId: "s1", title: "Semi", subtitle: "Next · Sat · 10 AM", nextSessionId: "ses_9", nextStartsAt: nil, eligible: true, kind: "semi_private")
        let plain = Self.group("g1")
        #expect(InviteGroupFit.isSemiPrivate(semi))
        #expect(!InviteGroupFit.isSemiPrivate(plain))
        #expect(InviteGroupFit.semiEntry(groups: [plain, semi])?.offeringId == "s1")
        #expect(InviteGroupFit.semiEntry(groups: [plain]) == nil)
    }

    @Test func groupKindDefaultsToNilAndDecodesWithoutIt() throws {
        #expect(Self.group("g1").kind == nil)
        let json = #"{"offeringId":"g9","title":"T","subtitle":"S","nextSessionId":"ses","eligible":true,"kind":"semi_private"}"#
        let decoded = try VamoJSON.decoder().decode(InviteTargets.Group.self, from: Data(json.utf8))
        #expect(decoded.kind == "semi_private")
        let bare = #"{"offeringId":"g9","title":"T","subtitle":"S","nextSessionId":"ses","eligible":true}"#
        #expect(try VamoJSON.decoder().decode(InviteTargets.Group.self, from: Data(bare.utf8)).kind == nil)
    }
}
