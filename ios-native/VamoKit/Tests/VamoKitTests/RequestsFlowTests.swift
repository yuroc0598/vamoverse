import Foundation
import Testing
@testable import VamoKit

struct RequestsFlowTests {
    private func pending() throws -> ConnectionRequests {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.player.pending.json" }).data, as: ConnectionRequests.self)
    }

    private func opened(userId: String = "usr_maya") throws -> (RequestsCoordinator, RequestsFlow.Ticket) {
        var coordinator = RequestsCoordinator(board: RequestsBoard(requests: try pending()))
        let ticket = coordinator.open(userId: userId, signInGeneration: 1)
        return (coordinator, ticket)
    }

    private let maya = "usr_maya"
    private func at(_ user: String?, _ generation: Int = 1) -> SessionNow { SessionNow(userId: user, signInGeneration: generation) }
    private let offline = APIError(code: "network", message: "The Internet connection appears to be offline.", status: 0)
    private let unauthorized = APIError(code: "unauthorized", message: "Please sign in.", status: 401)
    private let notFound = APIError(code: "not_found", message: "Request not found.", status: 404)

    @Test func aValidAcceptRemovesTheRowToastsRefreshesAndArmsTheHandoffForThatAcceptOnly() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId, name = c.board.incoming[0].person.name
        let began = c.beginAnswer(id, t, now: at(maya))
        let fx = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(maya))
        #expect(began && fx.toast == .success(RequestsCopy.connected(name)) && fx.dataChanged && fx.refreshBoard && fx.leave && fx.handle == nil)
        #expect(c.board.request(id) == nil && c.board.displayRequest(id) != nil && c.board.wasAnsweredHere(id) && c.board.count == 2)
        #expect(c.handoff.pending == RequestsHandoff.Pending(threadId: "cnv_1", userId: maya, requestId: id, generation: t.generation, signInGeneration: 1))
        let claimed = c.claimHandoff(generation: t.generation)
        let again = c.claimHandoff(generation: t.generation)
        #expect(claimed?.threadId == "cnv_1" && claimed?.requestId == id && again == nil && c.handoff.pending == nil)
    }

    @Test func aValidDeclineIsSilentLocallyAndOpensNothing() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        let fx = c.answerSucceeded(.decline, id: id, threadId: nil, t, now: at(maya))
        let claimed = c.claimHandoff(generation: t.generation)
        #expect(began && fx.toast == nil && !fx.leave && fx.dataChanged && fx.refreshBoard && fx.handle == nil)
        #expect(fx == RequestsEffects(toast: nil, handle: nil, dataChanged: true, refreshBoard: true, leave: false))
        #expect(c.handoff.pending == nil && claimed == nil && c.board.count == 2 && c.board.request(id) == nil)
    }

    @Test func presenceFollowsSignInTabAndTheRequestsScreen() {
        func state(_ user: String?, chat: Bool, shown: Bool) -> RequestsPresence {
            RequestsPresence.evaluate(ticketUserId: "usr_maya", ticketSignInGeneration: 1, now: SessionNow(userId: user, signInGeneration: 1), chatTabSelected: chat, requestsShown: shown)
        }
        #expect(state("usr_maya", chat: true, shown: true) == .live)
        #expect(state("usr_maya", chat: true, shown: false) == .popped)
        #expect(state("usr_maya", chat: false, shown: true) == .leftChat)
        #expect(state("usr_maya", chat: false, shown: false) == .leftChat)
        #expect(state(nil, chat: true, shown: true) == .signedOut)
        #expect(state("usr_other", chat: true, shown: true) == .signedOut)
        let sameUserNewSignIn = RequestsPresence.evaluate(ticketUserId: "usr_maya", ticketSignInGeneration: 1, now: SessionNow(userId: "usr_maya", signInGeneration: 2), chatTabSelected: true, requestsShown: true)
        #expect(sameUserNewSignIn == .signedOut)
    }

    @Test func aLateSuccessAfterSignOutOrAnAccountSwitchTouchesNothingAtAll() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        let before = c
        let signedOut = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(nil))
        let switched = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at("usr_other"))
        #expect(began && signedOut == .none && switched == .none && c == before)
        #expect(c.handoff.pending == nil && c.board.isBusy(id) && c.board.count == 3)
    }

    @Test func aLateErrorAfterSignOutNeverCallsHandleNorToastsNorRefreshes() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        let before = c
        var results: [RequestsEffects] = []
        for error in [unauthorized, notFound, offline] {
            results.append(c.answerFailed(id: id, error: error, t, now: at(nil)))
            results.append(c.answerFailed(id: id, error: error, t, now: at("usr_other")))
        }
        #expect(began && results.count == 6 && results.allSatisfy { $0 == .none && $0.handle == nil && $0.toast == nil && !$0.dataChanged && !$0.refreshBoard })
        #expect(c == before)
    }

    @Test func switchingTabsWhileAnAcceptIsInFlightLeavesNoToastNoNavigationAndNoHandoffButStillRefreshesTheSameSession() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        c.reconcile(.leftChat)
        let fx = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(maya))
        #expect(began && fx.toast == nil && !fx.leave && !fx.refreshBoard && fx.dataChanged && fx.handle == nil)
        #expect(c.handoff.pending == nil && c.board.count == 3)
    }

    @Test func backingOutOfRequestsWhileADeclineIsInFlightIsTheSame() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        c.reconcile(.popped)
        let ok = c.answerSucceeded(.decline, id: id, threadId: nil, t, now: at(maya))
        let again = c.beginAnswer(c.board.incoming[1].requestId, t, now: at(maya))
        #expect(began && ok.toast == nil && !ok.leave && ok.dataChanged && !ok.refreshBoard && !again && c.board.count == 3)
    }

    @Test func aLateErrorAfterLeavingTheFlowButInTheSameSessionOnlyRoutesTheRealRefusalAndRefreshesData() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        c.reconcile(.popped)
        let fx = c.answerFailed(id: id, error: unauthorized, t, now: at(maya))
        #expect(began && fx.toast == nil && fx.handle == unauthorized && fx.dataChanged && !fx.refreshBoard && c.board.isBusy(id))
    }

    @Test func signingOutEndsTheSessionSoNothingLateEverTouchesAnythingEvenWhenTheSameUserSignsInAgain() throws {
        var (c, t) = try opened()
        let id = c.board.incoming[0].requestId
        let began = c.beginAnswer(id, t, now: at(maya))
        c.reconcile(.signedOut)
        let success = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(maya))
        let failure = c.answerFailed(id: id, error: unauthorized, t, now: at(maya))
        let load = c.loadFailed(unauthorized, quiet: true, t, now: at(maya))
        let reuse = c.beginAnswer(c.board.incoming[1].requestId, t, now: at(maya))
        #expect(began && success == .none && failure == .none && load == .none && !reuse && c.handoff.pending == nil)
    }

    @Test func aReopenedFlowIsANewFlowAndAnOldTicketNeverWorksInIt() throws {
        var (c, old) = try opened()
        c.reconcile(.popped)
        let fresh = c.open(userId: maya, signInGeneration: 1)
        let id = c.board.incoming[0].requestId
        let oldBegan = c.beginAnswer(id, old, now: at(maya))
        let freshBegan = c.beginAnswer(id, fresh, now: at(maya))
        let stale = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", old, now: at(maya))
        #expect(!oldBegan && freshBegan && stale.toast == nil && !stale.leave && c.handoff.pending == nil && c.board.isBusy(id))
    }

    @Test func aLateLoadIsDroppedAfterTheFlowOrSessionEnds() throws {
        var (c, t) = try opened()
        let maybeToken = c.beginLoad(t, now: at(maya))
        let token = try #require(maybeToken)
        c.loadSucceeded(token, ConnectionRequests(incoming: [], outgoing: []), t, now: at("usr_other"))
        let afterSwitch = (c.board.count, c.loaded)
        let fx = c.loadFailed(unauthorized, quiet: true, t, now: at(nil))
        c.reconcile(.popped)
        let reload = c.beginLoad(t, now: at(maya))
        c.loadSucceeded(token, ConnectionRequests(incoming: [], outgoing: []), t, now: at(maya))
        #expect(afterSwitch.0 == 3 && !afterSwitch.1 && fx == .none && reload == nil && c.board.count == 3)
    }

    @Test func aLoadFailureInTheLiveFlowKeepsTheErrorUntilSomethingLoadsAndStillRoutes401() throws {
        var c = RequestsCoordinator()
        let t = c.open(userId: maya, signInGeneration: 1)
        let fx = c.loadFailed(unauthorized, quiet: false, t, now: at(maya))
        let failedState = (c.loadFailure, c.loaded)
        let maybeToken = c.beginLoad(t, now: at(maya))
        let token = try #require(maybeToken)
        let full = try pending()
        c.loadSucceeded(token, full, t, now: at(maya))
        let loadedState = (c.loaded, c.loadFailure, c.board.count)
        let quiet = c.loadFailed(offline, quiet: true, t, now: at(maya))
        #expect(fx.handle == unauthorized && failedState.0 == "Please sign in." && !failedState.1)
        #expect(loadedState.0 && loadedState.1 == nil && loadedState.2 == 3 && c.loaded && c.loadFailure == nil && quiet.handle == offline)
    }

    @Test func aLiveFailureKeepsOrDropsTheRowAndRefreshesButNeverOpensAThread() throws {
        var (c, t) = try opened()
        let first = c.board.incoming[0].requestId, second = c.board.incoming[1].requestId
        let began1 = c.beginAnswer(first, t, now: at(maya)), began2 = c.beginAnswer(second, t, now: at(maya))
        let gone = c.answerFailed(id: first, error: notFound, t, now: at(maya))
        let kept = c.answerFailed(id: second, error: offline, t, now: at(maya))
        #expect(began1 && began2 && gone.toast == .gone && gone.refreshBoard && gone.dataChanged && c.board.request(first) == nil)
        #expect(kept.toast == .failure(offline) && c.board.request(second) != nil && !c.board.isBusy(second))
        #expect(c.handoff.pending == nil && !gone.leave && !kept.leave)
    }

    @Test func theHandoffNeedsTheIntendedPopAndOnlyOpensForTheAccountAndTabThatArmedIt() {
        var h = RequestsHandoff()
        h.arm(threadId: "cnv_1", userId: maya, requestId: "crq_1", generation: 4, signInGeneration: 1)
        let beforePop = h.take(now: at(maya), chatTabSelected: true)
        #expect(beforePop == nil && h.pending != nil)                                        // an appear before the intended pop opens nothing and keeps the handoff waiting
        h.arm(threadId: "cnv_2", userId: maya, requestId: "crq_2", generation: 5, signInGeneration: 1)
        h.requestPop(generation: 5)
        h.markPopped(generation: 4)                                                           // a pop of a different flow does not count
        let wrongFlow = h.take(now: at(maya), chatTabSelected: true)
        h.arm(threadId: "cnv_3", userId: maya, requestId: "crq_3", generation: 6, signInGeneration: 1)
        h.requestPop(generation: 6)
        h.markPopped(generation: 6)
        let otherAccount = h.take(now: at("usr_other"), chatTabSelected: true)
        h.arm(threadId: "cnv_4", userId: maya, requestId: "crq_4", generation: 7, signInGeneration: 1)
        h.requestPop(generation: 7)
        h.markPopped(generation: 7)
        let otherTab = h.take(now: at(maya), chatTabSelected: false)
        h.arm(threadId: "cnv_5", userId: maya, requestId: "crq_5", generation: 8, signInGeneration: 1)
        h.requestPop(generation: 8)
        h.markPopped(generation: 8)
        h.cancel()
        let cancelled = h.take(now: at(maya), chatTabSelected: true)
        h.arm(threadId: "cnv_6", userId: maya, requestId: "crq_6", generation: 9, signInGeneration: 1)
        h.requestPop(generation: 9)
        h.markPopped(generation: 9)
        let ok = h.take(now: at(maya), chatTabSelected: true), twice = h.take(now: at(maya), chatTabSelected: true)
        #expect(wrongFlow == nil && otherAccount == nil && otherTab == nil && cancelled == nil && ok == "cnv_6" && twice == nil)
    }

    @Test func theAcceptThenPopHandoffSurvivesThePopButNotAnEarlyTabSwitchOrSignOut() throws {
        func accepted() throws -> (RequestsCoordinator, RequestsFlow.Ticket, String) {
            var (c, t) = try opened()
            let id = c.board.incoming[0].requestId
            _ = c.beginAnswer(id, t, now: at(maya))
            _ = c.answerSucceeded(.accept, id: id, threadId: "cnv_1", t, now: at(maya))
            return (c, t, id)
        }
        var (c, t, _) = try accepted()
        c.reconcile(.popped)                                                                  // the accept's own pop
        var screen = RequestsHandoff()
        if let pending = c.claimHandoff(generation: t.generation) { screen.adopt(pending) }
        screen.requestPop(generation: t.generation)
        screen.markPopped(generation: t.generation)
        let opens = screen.take(now: at(maya), chatTabSelected: true)
        #expect(opens == "cnv_1")

        var (early, _, _) = try accepted()
        early.reconcile(.leftChat)                                                            // switched tab before the pop finished
        #expect(early.handoff.pending == nil)
        var (out, _, _) = try accepted()
        out.reconcile(.signedOut)
        #expect(out.handoff.pending == nil)

        var (plain, tp) = try opened()
        plain.reconcile(.popped)                                                              // a plain back: nothing was armed
        let none = plain.claimHandoff(generation: tp.generation)
        #expect(none == nil)
    }

    @Test func aPopTheAcceptDidNotAskForNeverReleasesTheHandoff() {
        var h = RequestsHandoff()
        h.arm(threadId: "cnv_1", userId: maya, requestId: "crq_1", generation: 3, signInGeneration: 1)
        h.markPopped(generation: 3)                                                           // the user swiped back on their own
        let taken = h.take(now: at(maya), chatTabSelected: true)
        #expect(taken == nil && h.pending?.popped == false && h.pending?.popRequested == false)
        h.requestPop(generation: 2)
        h.markPopped(generation: 3)
        #expect(h.pending?.popped == false)                                                   // a pop request for another flow does not count either
    }
}
