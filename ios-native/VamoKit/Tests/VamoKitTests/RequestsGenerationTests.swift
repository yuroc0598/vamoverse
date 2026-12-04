import Foundation
import Testing
@testable import VamoKit

struct RequestsGenerationTests {
    private let maya = "usr_maya"
    private func at(_ generation: Int, _ user: String? = "usr_maya") -> SessionNow { SessionNow(userId: user, signInGeneration: generation) }
    private let offline = APIError(code: "network", message: "The Internet connection appears to be offline.", status: 0)
    private let unauthorized = APIError(code: "unauthorized", message: "Please sign in.", status: 401)
    private let notFound = APIError(code: "not_found", message: "Request not found.", status: 404)

    private func pending() throws -> ConnectionRequests {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.player.pending.json" }).data, as: ConnectionRequests.self)
    }

    private func opened(generation: Int = 1) throws -> (RequestsCoordinator, RequestsFlow.Ticket) {
        var coordinator = RequestsCoordinator(board: RequestsBoard(requests: try pending()))
        let ticket = coordinator.open(userId: maya, signInGeneration: generation)
        return (coordinator, ticket)
    }

    @Test func everyLateCompletionAfterASameUserReSignInIsDroppedWholesale() throws {
        var (c, t) = try opened(generation: 1)
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(1))
        let token = c.beginLoad(t, now: at(1))
        let before = c
        let success = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(2))
        let declined = c.answerSucceeded(.decline, id: id, threadId: nil, t, now: at(2))
        let unauth = c.answerFailed(id: id, error: unauthorized, t, now: at(2))
        let gone = c.answerFailed(id: id, error: notFound, t, now: at(2))
        let off = c.answerFailed(id: id, error: offline, t, now: at(2))
        let loadFailure = c.loadFailed(unauthorized, quiet: true, t, now: at(2))
        c.loadSucceeded(try #require(token), ConnectionRequests(incoming: [], outgoing: []), t, now: at(2))
        let again = c.beginAnswer(c.board.incoming[1].requestId, t, now: at(2))
        let reload = c.beginLoad(t, now: at(2))
        #expect(began && success == .none && declined == .none && unauth == .none && gone == .none && off == .none && loadFailure == .none)
        #expect(unauth.handle == nil && !again && reload == nil && c == before && c.handoff.pending == nil)
    }

    @Test func aGenuine401AtTheCurrentGenerationStillReachesHandleOnce() throws {
        var (c, t) = try opened(generation: 3)
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(3))
        let fx = c.answerFailed(id: id, error: unauthorized, t, now: at(3))
        #expect(began && fx.handle == unauthorized && fx.dataChanged && fx.toast == .failure(unauthorized))
    }

    @Test func aValidSameSessionCompletionStillRefreshesDataAfterLeavingTheTabOrGoingBack() throws {
        for presence in [RequestsPresence.leftChat, .popped] {
            var (c, t) = try opened(generation: 2)
            let id = c.board.incoming[0].requestId, other = c.board.incoming[1].requestId
            let began = c.beginAnswer(id, t, now: at(2)), began2 = c.beginAnswer(other, t, now: at(2))
            c.reconcile(presence)
            let ok = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(2))
            let bad = c.answerFailed(id: other, error: unauthorized, t, now: at(2))
            #expect(began && began2 && ok.dataChanged && ok.toast == nil && !ok.leave && !ok.refreshBoard)
            #expect(bad.handle == unauthorized && bad.dataChanged && bad.toast == nil && !bad.refreshBoard)
            #expect(c.handoff.pending == nil && c.board.count == 3)
        }
    }

    @Test func signingOutAndInTwiceKillsTheOldestAndTheMiddleTickets() throws {
        var (oldest, t1) = try opened(generation: 1)
        var (middle, t2) = try opened(generation: 2)
        let id = oldest.board.incoming[0].requestId
        let a = oldest.beginAnswer(id, t1, now: at(1))
        let b = middle.beginAnswer(id, t2, now: at(2))
        let lateOldest = oldest.answerSucceeded(.accept, id: id, threadId: "cnv_1", t1, now: at(3))
        let lateMiddle = middle.answerSucceeded(.accept, id: id, threadId: "cnv_2", t2, now: at(3))
        #expect(a && b && lateOldest == .none && lateMiddle == .none && oldest.handoff.pending == nil && middle.handoff.pending == nil)
    }

    @Test func aQuietRefreshScheduledByAValidCompletionIsDroppedIfTheGenerationMovesBeforeItRuns() throws {
        var (c, t) = try opened(generation: 1)
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(1))
        let fx = c.answerSucceeded(.decline, id: id, threadId: nil, t, now: at(1))
        #expect(began && fx.refreshBoard)
        let before = c
        let token = c.beginLoad(t, now: at(2))
        let failure = c.loadFailed(unauthorized, quiet: true, t, now: at(2))
        #expect(token == nil && failure == .none && failure.handle == nil && c == before)
    }

    @Test func aHandoffArmedInOneSignInIsRefusedInTheNextEvenForTheSameUser() throws {
        var (c, t) = try opened(generation: 1)
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(1))
        let fx = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(1))
        var screen = RequestsHandoff()
        if let pending = c.claimHandoff(generation: t.generation) { screen.adopt(pending) }
        screen.requestPop(generation: t.generation)
        screen.markPopped(generation: t.generation)
        let refused = screen.take(now: at(2), chatTabSelected: true)
        #expect(began && fx.leave && refused == nil && screen.pending == nil)

        var (d, td) = try opened(generation: 5)
        let idd = d.board.incoming[0].requestId
        _ = d.beginAnswer(idd, td, now: at(5))
        _ = d.answerSucceeded(.accept, id: idd, threadId: "cnv_9", td, now: at(5))
        var screen2 = RequestsHandoff()
        if let pending = d.claimHandoff(generation: td.generation) { screen2.adopt(pending) }
        screen2.requestPop(generation: td.generation)
        screen2.markPopped(generation: td.generation)
        let accepted = screen2.take(now: at(5), chatTabSelected: true)
        #expect(accepted == "cnv_9")
    }

    @Test func aStaleCompletionNeverSchedulesARefreshNorArmsAHandoff() throws {
        var (c, t) = try opened(generation: 1)
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(1))
        let stale = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(2))
        #expect(began && stale == .none && !stale.refreshBoard && !stale.leave && !stale.dataChanged && c.handoff.pending == nil)
        let claimed = c.claimHandoff(generation: t.generation)
        #expect(claimed == nil)
    }

    @Test func aTicketFromAnEarlierOpenNeverWorksInALaterFlowEvenAtTheSameGeneration() throws {
        var (c, old) = try opened(generation: 1)
        c.reconcile(.popped)
        let fresh = c.open(userId: maya, signInGeneration: 1)
        let id = c.board.incoming[0].requestId
        let oldBegan = c.beginAnswer(id, old, now: at(1))
        let freshBegan = c.beginAnswer(id, fresh, now: at(1))
        #expect(!oldBegan && freshBegan && old != fresh)
    }

    @Test func presenceTreatsAReplacedSessionAsSignedOutWhateverTheTabAndScreenStateIs() {
        for chat in [true, false] {
            for shown in [true, false] {
                let p = RequestsPresence.evaluate(ticketUserId: maya, ticketSignInGeneration: 1, now: SessionNow(userId: maya, signInGeneration: 2), chatTabSelected: chat, requestsShown: shown)
                #expect(p == .signedOut)
            }
        }
    }
}
