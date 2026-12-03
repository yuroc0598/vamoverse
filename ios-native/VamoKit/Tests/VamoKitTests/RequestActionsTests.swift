import Foundation
import Testing
@testable import VamoKit

struct RequestActionsTests {
    private func pending() throws -> ConnectionRequests {
        try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.player.pending.json" }).data, as: ConnectionRequests.self)
    }

    private func notFound() -> APIError { APIError(code: "not_found", message: "Request not found.", status: 404) }
    private let offline = APIError(code: "network", message: "The Internet connection appears to be offline.", status: 0)

    @Test func aSecondTapOnTheSameRequestIsRefusedWhileTheFirstIsInFlight() throws {
        var board = RequestsBoard(requests: try pending())
        let id = board.incoming[0].requestId
        let first = board.begin(id), again = board.begin(id), other = board.begin(board.incoming[1].requestId)
        #expect(first && !again && board.isBusy(id) && !board.canAct(id) && other)
    }

    @Test func anUnknownRequestCanNeverStartAnAction() throws {
        var board = RequestsBoard(requests: try pending())
        let started = board.begin("crq_missing")
        #expect(!started && board.inFlight.isEmpty)
        var empty = RequestsBoard()
        let startedEmpty = empty.begin("x")
        #expect(!startedEmpty && empty.count == 0)
    }

    @Test func anAnsweredRequestLeavesTheListAndFreesItsSlot() throws {
        var board = RequestsBoard(requests: try pending())
        let id = board.incoming[0].requestId
        board.begin(id)
        board.answered(id)
        #expect(board.count == 2 && board.request(id) == nil && !board.isBusy(id))
        let again = board.begin(id)
        #expect(!again)
    }

    @Test func aGoneRequestIsRemovedWithAPlainMessageAndOtherFailuresKeepTheRow() throws {
        var board = RequestsBoard(requests: try pending())
        let first = board.incoming[0].requestId, second = board.incoming[1].requestId
        board.begin(first)
        let goneOutcome = board.failed(first, notFound())
        #expect(goneOutcome == .gone && board.request(first) == nil && board.count == 2)
        board.begin(second)
        let keptOutcome = board.failed(second, offline)
        #expect(keptOutcome == .kept("The Internet connection appears to be offline."))
        #expect(board.request(second) != nil && !board.isBusy(second) && board.count == 2)
        let retry = board.begin(second)
        #expect(retry)                                     // a failed try can be tried again
    }

    @Test func aRefreshThatStartedBeforeAnAnswerCannotBringTheRowBack() throws {
        var board = RequestsBoard(requests: try pending())
        let stale = try pending()
        let token = board.beginLoad()
        let id = board.incoming[0].requestId
        board.begin(id)
        board.answered(id)                                  // accepted while the older refresh is still in flight
        let applyStale = board.applyLoad(token, stale)
        #expect(!applyStale && board.request(id) == nil && board.count == 2)
        let fresh = board.beginLoad()
        let server = RequestsList.removing(id, from: stale)
        let applyFresh = board.applyLoad(fresh, server)
        #expect(applyFresh && board.count == 2)
    }

    @Test func aNewerRefreshWinsOverAnOlderOne() throws {
        var board = RequestsBoard()
        let older = board.beginLoad(), newer = board.beginLoad()
        let full = try pending()
        let one = RequestsList.removing(full.incoming[0].requestId, from: full)
        let applyNewer = board.applyLoad(newer, one)
        #expect(applyNewer && board.count == 2)
        let applyOlder = board.applyLoad(older, full)
        #expect(!applyOlder && board.count == 2)
    }

    @Test func aRefreshKeepsAnInFlightRowBusyAndDropsBusyIdsTheServerNoLongerHas() throws {
        var board = RequestsBoard(requests: try pending())
        let kept = board.incoming[0].requestId, dropped = board.incoming[1].requestId
        board.begin(kept); board.begin(dropped)
        let server = RequestsList.removing(dropped, from: try pending())
        let token = board.beginLoad()
        let applied = board.applyLoad(token, server)
        #expect(applied)
        #expect(board.isBusy(kept) && !board.isBusy(dropped) && board.request(dropped) == nil)
    }

    @Test func aFailedActionThenAnEmptyServerListEndsInAnEmptyBoard() throws {
        var board = RequestsBoard(requests: try pending())
        for request in board.incoming {
            board.begin(request.requestId)
            board.answered(request.requestId)
        }
        #expect(board.count == 0 && board.inFlight.isEmpty)
        let empty = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.requests.player.after.json" }).data, as: ConnectionRequests.self)
        let token = board.beginLoad()
        let appliedEmpty = board.applyLoad(token, empty)
        #expect(appliedEmpty && board.count == 0)
    }

    @Test func theCopyMatchesTheTour() {
        #expect(RequestsCopy.accept == "Accept" && RequestsCopy.decline == "Decline" && RequestsCopy.empty == "No requests.")
        #expect(RequestsCopy.gone == "This request is gone." && RequestsCopy.declined == "Declined. They aren’t told.")
        #expect(RequestsCopy.connected("Ken Ito") == "Connected with Ken." && RequestsCopy.connected("Priya") == "Connected with Priya.")
    }

    @Test func theActionFixturesAreWhatTheBoardAndTheOpenedThreadExpect() throws {
        let accepted = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.accept.player.json" }).data, as: ConnectionAccepted.self)
        #expect(accepted.threadId.hasPrefix("cnv_"))
        let declined = try FixtureTests.decode(try #require(FixtureTests.fixtures.first { $0.file == "connections.decline.player.json" }).data, as: ConnectionDeclined.self)
        #expect(declined.declined)
        let gone = try #require(FixtureTests.apiError("connections.accept.player.error-not-found.json"))
        var board = RequestsBoard(requests: try pending())
        let id = board.incoming[0].requestId
        board.begin(id)
        let outcome = board.failed(id, gone)
        #expect(outcome == .gone)
    }
}
