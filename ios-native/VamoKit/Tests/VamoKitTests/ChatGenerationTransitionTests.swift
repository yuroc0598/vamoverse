import Foundation
import Testing
@testable import VamoKit

struct ChatGenerationTransitionTests {
    private let loaded = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 4)

    private func error(_ status: Int, code: String = "x") -> APIError { APIError(code: code, message: "m", status: status) }

    private func message(shownAs: ChatShownAs? = .real, profile: ChatProfileTarget? = .provider(slug: "alex-rivera"), photo: String? = "/api/photos/a") -> ChatMessage {
        ChatMessage(id: "msg_1", senderName: "Alex Rivera", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text", senderPhotoUrl: photo, senderShownAs: shownAs, senderProfile: profile)
    }

    private func hiddenAndInert(_ current: GroupContext) {
        #expect(!ChatRead.visible(loaded: loaded, current: current))
        #expect(ChatProfileTap.face(message(), threadKind: "offering", loaded: loaded, current: current) == .none)
        #expect(ChatProfileTap.action(message(), threadKind: "offering", loaded: loaded, current: current, actionable: true) == .inert)
        #expect(ChatProfileTap.action(message(shownAs: .alias, profile: nil), threadKind: "offering", loaded: loaded, current: current, actionable: true) == .inert)
    }

    @Test func theGenerationBumpAloneInvalidatesTheSnapshotBeforeTheAccountIsReloadedForTheSameUser() {
        let beforeReload = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 5)
        #expect(loaded.userId == beforeReload.userId && loaded.threadId == beforeReload.threadId)
        hiddenAndInert(beforeReload)
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = GroupReadStart(context: loaded, sequence: gate.begin(), muteToken: mute.begin())
        #expect(ChatRead.clearsStale(read, current: beforeReload, cancelled: false, gate: gate))
        #expect(!GroupReadGate.mayApplyData(read, current: beforeReload, cancelled: false, gate: gate))
        #expect(!GroupReadGate.mayReportError(read, current: beforeReload, cancelled: false, gate: gate, mute: mute))
    }

    @Test func aDifferentUserNeverSeesThePreviousSnapshotBeforeDuringOrAfterTheAccountReload() {
        let pre = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 5)
        let post = GroupContext(userId: "usr_b", threadId: "cnv_1", signInGeneration: 5)
        let signedOut = GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 5)
        for current in [pre, post, signedOut] { hiddenAndInert(current) }
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = GroupReadStart(context: loaded, sequence: gate.begin(), muteToken: mute.begin())
        for current in [pre, post, signedOut] {
            #expect(ChatRead.clearsStale(read, current: current, cancelled: false, gate: gate))
            #expect(!GroupReadGate.mayReportError(read, current: current, cancelled: false, gate: gate, mute: mute))
        }
    }

    @Test func aSnapshotOfTheOldGenerationCanNeverComeBackWhenTheSameUserSignsInAgain() {
        for generation in [5, 6, 7, 100] {
            hiddenAndInert(GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: generation))
        }
        let fresh = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 6)
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = GroupReadStart(context: fresh, sequence: gate.begin(), muteToken: mute.begin())
        #expect(GroupReadGate.mayApplyData(read, current: fresh, cancelled: false, gate: gate))
        #expect(ChatRead.visible(loaded: read.context, current: fresh))
        #expect(!ChatRead.visible(loaded: loaded, current: fresh))
    }

    @Test func anOldReadsUnauthorizedAnswerAfterTheBumpCannotSignOutTheNewerSignInButACurrentDenialStillClears() {
        let afterBump = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 5)
        var gate = LatestReadGate()
        var mute = MuteState()
        let old = GroupReadStart(context: loaded, sequence: gate.begin(), muteToken: mute.begin())
        let current = GroupReadStart(context: afterBump, sequence: gate.begin(), muteToken: mute.begin())
        #expect(error(401).status == 401)
        #expect(!GroupReadGate.mayReportError(old, current: afterBump, cancelled: false, gate: gate, mute: mute))
        #expect(!ChatRead.clearsStale(old, current: afterBump, cancelled: false, gate: gate))
        #expect(GroupReadGate.mayReportError(current, current: afterBump, cancelled: false, gate: gate, mute: mute))
        #expect(!ChatRead.clearsStale(current, current: afterBump, cancelled: false, gate: gate))
        #expect(ChatRead.denies(error(404, code: "not_found")))
        #expect(!GroupReadGate.mayReportError(current, current: afterBump, cancelled: true, gate: gate, mute: mute))
    }

    @Test func theThreadStillHasToMatchSoAGenerationThatDidNotChangeOnAnotherThreadIsNotEnough() {
        let elsewhere = GroupContext(userId: "usr_a", threadId: "cnv_2", signInGeneration: 4)
        hiddenAndInert(elsewhere)
        #expect(ChatRead.visible(loaded: loaded, current: loaded))
        #expect(ChatProfileTap.action(message(), threadKind: "offering", loaded: loaded, current: loaded, actionable: true) == .provider(slug: "alex-rivera"))
    }

    @Test func aCurrentDenialClearsEvenWhenMuteChangedSinceTheReadStartedWhileOrdinaryErrorsStayGatedByTheMuteEpoch() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = GroupReadStart(context: loaded, sequence: gate.begin(), muteToken: mute.begin())
        let sequenceBefore = gate.begin()
        let newest = GroupReadStart(context: loaded, sequence: sequenceBefore, muteToken: mute.begin())
        let token = mute.begin()
        mute.applied(true)
        let epochAfter = mute.epoch
        #expect(token.epoch != newest.muteToken.epoch || epochAfter != newest.muteToken.epoch)
        let denial = error(404, code: "not_found"), forbidden = error(403, code: "forbidden"), transient = error(503, code: "unavailable"), unauthorized = error(401)
        #expect(!GroupReadGate.mayReportError(newest, current: loaded, cancelled: false, gate: gate, mute: mute))
        #expect(ChatRead.clearsOnDenial(denial, newest, current: loaded, cancelled: false, gate: gate))
        #expect(ChatRead.clearsOnDenial(forbidden, newest, current: loaded, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsOnDenial(transient, newest, current: loaded, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsOnDenial(unauthorized, newest, current: loaded, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsOnDenial(denial, read, current: loaded, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsOnDenial(denial, newest, current: loaded, cancelled: true, gate: gate))
        let replaced = GroupContext(userId: "usr_a", threadId: "cnv_1", signInGeneration: 5)
        #expect(!ChatRead.clearsOnDenial(denial, newest, current: replaced, cancelled: false, gate: gate))
        #expect(ChatRead.clearsStale(newest, current: replaced, cancelled: false, gate: gate))
        #expect(mute.epoch == epochAfter)
        let next = gate.begin()
        #expect(next == sequenceBefore + 1)
    }

    @Test func aDenialWithNoMuteChangeStillReportsThroughTheSharedGateAndOrdinaryBehaviourIsUnchanged() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = GroupReadStart(context: loaded, sequence: gate.begin(), muteToken: mute.begin())
        #expect(GroupReadGate.mayReportError(read, current: loaded, cancelled: false, gate: gate, mute: mute))
        #expect(ChatRead.clearsOnDenial(error(404, code: "not_found"), read, current: loaded, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsOnDenial(error(404), read, current: loaded, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsOnDenial(error(500, code: "internal"), read, current: loaded, cancelled: false, gate: gate))
    }
}
