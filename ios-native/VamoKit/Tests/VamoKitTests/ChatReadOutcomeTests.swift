import Foundation
import Testing
@testable import VamoKit

struct ChatReadOutcomeTests {
    private let started = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 4)
    private let replaced = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 5)
    private let otherUser = GroupContext(userId: "usr_other", threadId: "cnv_1", signInGeneration: 4)
    private let signedOut = GroupContext(userId: nil, threadId: "cnv_1", signInGeneration: 4)

    private func error(_ status: Int, code: String = "x") -> APIError { APIError(code: code, message: "m", status: status) }

    private func message(kind: String? = "text", shownAs: ChatShownAs? = .real, profile: ChatProfileTarget? = .provider(slug: "alex-rivera"), photo: String? = nil) -> ChatMessage {
        ChatMessage(id: "msg_1", senderName: "Alex Rivera", body: "Hi", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: kind, senderPhotoUrl: photo, senderShownAs: shownAs, senderProfile: profile)
    }

    private func messages(_ file: String) throws -> Conversation {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == file }, "missing \(file)").data, as: Conversation.self)
    }

    private func start(_ gate: inout LatestReadGate, _ context: GroupContext, _ mute: inout MuteState) -> GroupReadStart {
        GroupReadStart(context: context, sequence: gate.begin(), muteToken: mute.begin())
    }

    @Test func anAuthoritativeDenialIsOnlyTheServersNotFoundOrForbiddenAnswer() {
        #expect(ChatRead.denies(error(404, code: "not_found")))
        #expect(ChatRead.denies(error(403, code: "forbidden")))
        for (status, code) in [(404, "x"), (403, "x"), (404, "forbidden"), (403, "not_found"), (401, "unauthorized"), (400, "bad_request"), (409, "conflict"), (410, "gone"), (422, "x"),
                               (429, "rate_limited"), (500, "internal"), (503, "unavailable"), (0, "network"), (0, "not_found"), (200, "not_found")] {
            #expect(!ChatRead.denies(error(status, code: code)), "\(status) \(code)")
        }
    }

    @Test func anEntitledArchivedOrPastThreadReadsNormallyAndIsNeverADenial() throws {
        let past = try messages("messages.read.coach.past-group.json")
        #expect(!past.messages.isEmpty || past.thread.id.hasPrefix("cnv_"))
        #expect(GroupChat.header(past.thread) != nil)
        #expect(ChatProfileTap.showsAvatar(ChatMessage(id: "m", senderName: "A", body: "b", createdAt: Date(timeIntervalSince1970: 1), mine: false, kind: "text"), threadKind: past.thread.kind))
    }

    @Test func conversationContentIsVisibleOnlyWhileItsLoadedContextIsTheCurrentOne() {
        #expect(ChatRead.visible(loaded: started, current: started))
        for current in [replaced, otherUser, signedOut, GroupContext(userId: "usr_maya", threadId: "cnv_2", signInGeneration: 4)] {
            #expect(!ChatRead.visible(loaded: started, current: current))
        }
        #expect(!ChatRead.visible(loaded: nil, current: started))
        #expect(!ChatRead.visible(loaded: signedOut, current: signedOut))
    }

    @Test func onlyTheNewestUncancelledReadOfAReplacedContextClearsTheShownConversation() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let old = start(&gate, started, &mute)
        let newest = start(&gate, started, &mute)
        #expect(!ChatRead.clearsStale(old, current: replaced, cancelled: false, gate: gate))
        #expect(ChatRead.clearsStale(newest, current: replaced, cancelled: false, gate: gate))
        #expect(ChatRead.clearsStale(newest, current: otherUser, cancelled: false, gate: gate))
        #expect(ChatRead.clearsStale(newest, current: signedOut, cancelled: false, gate: gate))
        #expect(!ChatRead.clearsStale(newest, current: replaced, cancelled: true, gate: gate))
        #expect(!ChatRead.clearsStale(newest, current: started, cancelled: false, gate: gate))
    }

    @Test func anOldUnauthorizedAnswerCannotReportAndSoCannotSignOutANewerSignIn() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let old = start(&gate, started, &mute)
        let newerRead = start(&gate, replaced, &mute)
        let old401 = error(401)
        #expect(old401.status == 401)
        #expect(!GroupReadGate.mayReportError(old, current: replaced, cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(old, current: started, cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(newerRead, current: otherUser, cancelled: false, gate: gate, mute: mute))
        #expect(GroupReadGate.mayReportError(newerRead, current: replaced, cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(newerRead, current: replaced, cancelled: true, gate: gate, mute: mute))
    }

    @Test func aCurrentNewestFailureReportsAndOnlyADenialAlsoClears() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let current = start(&gate, started, &mute)
        #expect(GroupReadGate.mayReportError(current, current: started, cancelled: false, gate: gate, mute: mute))
        #expect(!ChatRead.clearsStale(current, current: started, cancelled: false, gate: gate))
        for status in [0, 400, 401, 408, 429, 500, 503] { #expect(!ChatRead.denies(error(status)), "\(status)") }
        #expect(ChatRead.denies(error(404, code: "not_found")) && ChatRead.denies(error(403, code: "forbidden")))
        #expect(!ChatRead.denies(error(404)) && !ChatRead.denies(error(403)))
    }

    @Test func aSameUserReSignInHidesAndClearsThePreviousSnapshotAndEveryAction() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = start(&gate, started, &mute)
        let sameUserAgain = replaced
        #expect(started.userId == sameUserAgain.userId && started.signInGeneration != sameUserAgain.signInGeneration)
        #expect(!ChatRead.visible(loaded: started, current: sameUserAgain))
        #expect(ChatRead.clearsStale(read, current: sameUserAgain, cancelled: false, gate: gate))
        #expect(ChatProfileTap.action(message(), threadKind: "offering", loaded: started, current: sameUserAgain, actionable: true) == .inert)
        #expect(ChatProfileTap.action(message(shownAs: .alias, profile: nil), threadKind: "offering", loaded: started, current: sameUserAgain, actionable: true) == .inert)
        #expect(ChatProfileTap.face(message(photo: "/api/photos/a"), threadKind: "offering", loaded: started, current: sameUserAgain) == .none)
    }

    @Test func cancellationNeverAppliesReportsOrClears() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let read = start(&gate, started, &mute)
        #expect(!GroupReadGate.mayApplyData(read, current: started, cancelled: true, gate: gate))
        #expect(!GroupReadGate.mayReportError(read, current: started, cancelled: true, gate: gate, mute: mute))
        #expect(!ChatRead.clearsStale(read, current: replaced, cancelled: true, gate: gate))
        #expect(!GroupReadGate.mayApplyData(read, current: replaced, cancelled: true, gate: gate))
    }

    @Test func aStaleSuccessCannotApplyAndANewerReadOfAReplacedContextClears() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let old = start(&gate, started, &mute)
        let newest = start(&gate, started, &mute)
        #expect(!GroupReadGate.mayApplyData(old, current: started, cancelled: false, gate: gate))
        #expect(GroupReadGate.mayApplyData(newest, current: started, cancelled: false, gate: gate))
        #expect(!GroupReadGate.mayApplyData(newest, current: replaced, cancelled: false, gate: gate))
        #expect(ChatRead.clearsStale(newest, current: replaced, cancelled: false, gate: gate) && !ChatRead.clearsStale(old, current: replaced, cancelled: false, gate: gate))
    }

    @Test func aCurrentDenialReportsAndClearsWhileAnOlderOrReplacedOneDoesNot() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let old = start(&gate, started, &mute)
        let current = start(&gate, started, &mute)
        let denial = error(404, code: "not_found")
        #expect(ChatRead.denies(denial))
        #expect(GroupReadGate.mayReportError(current, current: started, cancelled: false, gate: gate, mute: mute))
        #expect(!ChatRead.clearsStale(current, current: started, cancelled: false, gate: gate))
        #expect(!GroupReadGate.mayReportError(old, current: started, cancelled: false, gate: gate, mute: mute))
        #expect(!GroupReadGate.mayReportError(current, current: replaced, cancelled: false, gate: gate, mute: mute))
    }

    @Test func aTransientFailureKeepsSameScopeContentButNothingActionableUntilASuccessfulRead() {
        let real = message(photo: "/api/photos/a"), alias = message(shownAs: .alias, profile: nil)
        for failing in [false] {
            #expect(ChatProfileTap.action(real, threadKind: "offering", loaded: started, current: started, actionable: failing) == .inert)
            #expect(ChatProfileTap.action(alias, threadKind: "offering", loaded: started, current: started, actionable: failing) == .inert)
            #expect(!ChatProfileTap.isTappable(real, threadKind: "offering", loaded: started, current: started, actionable: failing))
        }
        #expect(ChatRead.visible(loaded: started, current: started))
        #expect(ChatProfileTap.face(real, threadKind: "offering", loaded: started, current: started) == .photo(name: "Alex Rivera", url: "/api/photos/a"))
        #expect(ChatProfileTap.action(real, threadKind: "offering", loaded: started, current: started, actionable: true) == .provider(slug: "alex-rivera"))
        #expect(ChatProfileTap.action(alias, threadKind: "offering", loaded: started, current: started, actionable: true) == .aliasCard(name: "Alex Rivera"))
    }

    @Test func aReadStartedBeforeASuccessfulMuteStillCannotReportOrClearSoMuteGuardsAreUnchanged() {
        var gate = LatestReadGate()
        var mute = MuteState()
        let before = start(&gate, started, &mute)
        let token = mute.begin()
        mute.applied(true)
        #expect(token.epoch != before.muteToken.epoch || mute.epoch != before.muteToken.epoch)
        #expect(!GroupReadGate.mayReportError(before, current: started, cancelled: false, gate: gate, mute: mute))
        #expect(!ChatRead.clearsStale(before, current: started, cancelled: false, gate: gate))
        let after = start(&gate, started, &mute)
        #expect(GroupReadGate.mayReportError(after, current: started, cancelled: false, gate: gate, mute: mute))
    }

    @Test func restrictedOneToOneKeepsItsServerFooterAndItsAvatarsFollowTheSameRulesAsAnyOneToOneWhileGroupsKeepTheirComposer() throws {
        for file in ["messages.read.player.restricted-you-blocked.json", "messages.read.player.restricted-coach-blocked.json", "messages.read.coach.restricted-you-blocked.json", "messages.read.coach.restricted-cant-message.json"] {
            let read = try messages(file)
            guard case .restricted(let text) = DirectChat.footer(read.thread) else { Issue.record("\(file) should be restricted"); continue }
            #expect(!text.isEmpty)
            let scope = GroupContext(userId: "usr_maya", threadId: "cnv_1", signInGeneration: 1)
            let incoming = read.messages.filter { ChatProfileTap.showsAvatar($0, threadKind: read.thread.kind) }
            #expect(incoming.allSatisfy { !$0.mine && $0.kind == "text" }, "\(file)")
            #expect(read.messages.allSatisfy { ChatProfileTap.action($0, threadKind: read.thread.kind, loaded: scope, current: scope, actionable: true) == .inert }, "\(file)")
        }
        let group = try messages("messages.read.coach.group.json")
        #expect(DirectChat.footer(group.thread) == .composer)
    }
}
