import Foundation
import Testing
@testable import VamoKit

actor Counter {
    private(set) var calls = 0
    private(set) var reloads = 0
    func call() { calls += 1 }
    func reload() { reloads += 1 }
}

struct AdultGroupRunnerTests {
    static let ref = "AAAAAAAAAAAAAAAAAAAAAA"
    static let other = "BBBBBBBBBBBBBBBBBBBBBB"
    static func members(_ refs: [String]) -> AdultGroupMembers { AdultGroupMembers(members: refs.map { AdultGroupMember(ref: $0, label: "m") }) }
    static let network = APIError(code: "network", message: "x", status: 0)
    static func err(_ status: Int, reason: String? = nil) -> APIError {
        APIError(code: "x", message: "m", status: status, details: reason.map { .object(["reason": .string($0)]) })
    }

    @Test func aSuccessReloadsOnceAndIsDone() async {
        let counter = Counter()
        let outcome = await AdultGroupRunner.write({ () async throws(APIError) -> Int in await counter.call(); return 1 }, reload: { await counter.reload() })
        let calls = await counter.calls
        let reloads = await counter.reloads
        #expect(outcome == .done && calls == 1 && reloads == 1, "one call, one reload")
    }

    @Test func aRefusalDoesNotReloadAndKeepsItsClass() async {
        let table: [(APIError, AdultGroupFailure)] = [
            (Self.err(403, reason: "not_group_admin"), .notAdmin),
            (Self.err(403, reason: "adult_groups_unavailable"), .unavailable),
            (Self.err(404), .notFound),
            (Self.err(400, reason: "group_full"), .full),
            (Self.err(429), .rateLimited),
            (Self.err(503, reason: "adult_groups_busy"), .busy),
            (Self.err(401), .signedOut),
        ]
        for (error, failure) in table {
            let counter = Counter()
            let outcome = await AdultGroupRunner.write({ () async throws(APIError) -> Int in throw error }, reload: { await counter.reload() })
            let reloads = await counter.reloads
            #expect(outcome == .refused(failure) && reloads == 0, "a definite refusal wrote nothing and needs no reload")
        }
    }

    @Test func everyUnconfirmedOutcomeReloadsAndIsNeverRetried() async {
        for error in [Self.network, Self.err(500), Self.err(502), Self.err(504), Self.err(503), APIError(code: "decoding", message: "x", status: 200)] {
            let counter = Counter()
            let outcome = await AdultGroupRunner.write({ () async throws(APIError) -> Int in await counter.call(); throw error }, reload: { await counter.reload() })
            let calls = await counter.calls
            let reloads = await counter.reloads
            #expect(outcome == .unconfirmed && calls == 1 && reloads == 1, "re-read, never replay")
        }
    }

    @Test func aSupersededCallIsStaleAndTouchesNothing() async {
        let counter = Counter()
        let outcome = await AdultGroupRunner.write({ () async throws(APIError) -> Int in throw APIError.superseded }, reload: { await counter.reload() })
        let reloads = await counter.reloads
        #expect(outcome == .stale && reloads == 0, "stale results are dropped")
    }

    @Test func removeIsDoneWhenTheRefIsGoneAfterAnUnknownOrNotFoundOutcome() async {
        for error in [Self.network, Self.err(500), Self.err(404)] {
            let outcome = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in throw error }, reload: { Self.members([Self.other]) })
            #expect(outcome == .done, "the member is gone after the re-read")
        }
    }

    @Test func removeKeepsTheTruthWhenTheRefIsStillThere() async {
        let unknown = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in throw Self.network }, reload: { Self.members([Self.ref, Self.other]) })
        let missing = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in throw Self.err(404) }, reload: { Self.members([Self.ref]) })
        let unreadable = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in throw Self.network }, reload: { nil })
        #expect(unknown == .unconfirmed, "still listed after an unknown outcome")
        #expect(missing == .refused(.notFound), "a 404 for a listed ref is a refusal")
        #expect(unreadable == .unconfirmed, "an unreadable re-read proves nothing")
    }

    @Test func removeNeverSendsAMalformedRefAndRefusesOtherFailuresPlainly() async {
        let counter = Counter()
        let bad = await AdultGroupRunner.removeMember(ref: "short", { () async throws(APIError) -> Int in await counter.call(); return 1 }, reload: { nil })
        let calls = await counter.calls
        #expect(bad == .refused(.notFound) && calls == 0, "malformed refs are never sent")
        let forbidden = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in throw Self.err(403, reason: "not_group_admin") }, reload: { Self.members([Self.ref]) })
        #expect(forbidden == .refused(.notAdmin), "not admin")
        let stale = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in throw APIError.superseded }, reload: { Self.members([]) })
        #expect(stale == .stale, "superseded is stale")
        let done = await AdultGroupRunner.removeMember(ref: Self.ref, { () async throws(APIError) -> Int in 1 }, reload: { Self.members([]) })
        #expect(done == .done, "success")
    }

    @Test func leaveIsDoneOnSuccessAndWhenTheGroupIsAlreadyGone() async {
        let ok = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in 1 }, stillMember: { true })
        let second = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in throw Self.err(404) }, stillMember: { true })
        #expect(ok == .done && second == .done, "leaving twice is fine")
    }

    @Test func anUnknownLeaveIsResolvedByWhetherTheViewerIsStillAMember() async {
        let left = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in throw Self.network }, stillMember: { false })
        let still = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in throw Self.network }, stillMember: { true })
        let unread = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in throw Self.network }, stillMember: { nil })
        #expect(left == .done && still == .unconfirmed && unread == .unconfirmed, "only a confirmed departure is done")
        let refused = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in throw Self.err(503, reason: "deletion_busy") }, stillMember: { false })
        let stale = await AdultGroupRunner.leave({ () async throws(APIError) -> Int in throw APIError.superseded }, stillMember: { false })
        #expect(refused == .refused(.busy) && stale == .stale, "busy and stale are reported as such")
    }

    @Test func theAdminStateIsBuiltFromTheMembersReadAndTheThreadMode() throws {
        let json = #"{"members":[{"ref":"AAAAAAAAAAAAAAAAAAAAAA","admin":true,"me":true,"label":"Me"},{"ref":"BBBBBBBBBBBBBBBBBBBBBB","label":"Ann"}],"canLeave":true}"#
        let members = try JSONDecoder().decode(AdultGroupMembers.self, from: Data(json.utf8))
        let state = AdultGroupAdminState.make(threadId: "t", title: "G", mode: "announcement", members: members)
        #expect(state.isAdmin && state.posting == .adminOnly && state.canLeave && state.memberCount == 2, "admin from the viewer's own row, mode from the thread")
        let plain = AdultGroupAdminState.make(threadId: "t", title: "G", mode: nil, members: members, admissionsAvailable: false)
        #expect(plain.posting == .everyone && plain.admissionsAvailable == false, "an unknown mode shows Everyone; admissions pass through")
    }
}
