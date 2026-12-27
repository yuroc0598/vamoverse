import Foundation
import Testing
@testable import VamoKit

struct TodoThreadTests {
    static let wireForActions = wire

    private static let wire = """
    {"count":2,"pinned":{"title":"To do","count":2,"preview":"Check Sarah’s $35 Venmo","at":"2026-12-06T18:00:00.000Z"},
     "open":[
      {"id":"claim:o1","kind":"claim","title":"Check Sarah’s $35 Venmo","context":"Ava · Tue Junior Development","detail":"Sarah says she paid $35 on Venmo. Check it.","at":"2026-12-06T18:00:00.000Z","state":"open","outcome":null,"completedAt":null,"pending":null,"manual":false,"path":"/money",
       "actions":[{"key":"got","label":"Got it","style":"primary","command":"payments.markPaid","input":{"orderId":"o1"},"path":null,"confirm":null},
                  {"key":"remind","label":"Remind","style":"secondary","command":"payments.remind","input":{"orderId":"o1"},"path":null,"confirm":{"text":"Send a reminder?","confirmLabel":"Remind"}}]},
      {"id":"attendance:s9","kind":"attendance","title":"Take attendance","context":"Sunday group","detail":"Who came to Sunday group?","at":"2026-12-05T17:00:00Z","state":"open","outcome":null,"completedAt":null,"pending":"Reminder sent to Sarah · still waiting","manual":false,"path":"/sessions/s9",
       "actions":[{"key":"all","label":"Everyone came","style":"primary","command":"sessions.attendance","input":{"sessionId":"s9"},"path":null,"confirm":null}]}],
     "done":[{"id":"request:b1","kind":"join_request","title":"Ken asked to join Adult Advanced Group","context":"Adult Advanced Group","detail":"Ken asked to join.","at":"2026-12-04T10:00:00Z","state":"done","outcome":"Let Ken in","completedAt":"2026-12-04T11:00:00Z","pending":null,"manual":false,"path":"/sessions/s1","actions":[]}],
     "history":{"days":30,"limit":50}}
    """

    private func decode() throws -> TodoThread {
        try VamoJSON.decoder().decode(TodoThread.self, from: Data(Self.wire.utf8))
    }

    @Test func theThreadDecodesEveryContractFieldAndKeepsTheServersOrder() throws {
        let thread = try decode()
        #expect(thread.count == 2 && thread.pinned.title == "To do" && thread.pinned.count == 2 && thread.pinned.at != nil)
        #expect(thread.open.map(\.id) == ["claim:o1", "attendance:s9"] && thread.done.map(\.id) == ["request:b1"])
        #expect(thread.history.days == 30 && thread.history.limit == 50)
        let first = thread.open[0]
        #expect(first.kind == "claim" && first.title == "Check Sarah’s $35 Venmo" && first.context == "Ava · Tue Junior Development" && first.manual == false && first.path == "/money")
        #expect(first.primary?.key == "got" && first.secondary?.key == "remind" && first.secondary?.confirm?.confirmLabel == "Remind")
    }

    @Test func aRowShowsContextWhileOpenThePendingLineAfterARemindAndTheOutcomeWhenDone() throws {
        let thread = try decode()
        #expect(thread.open[0].secondLine == "Ava · Tue Junior Development")
        #expect(thread.open[1].secondLine == "Reminder sent to Sarah · still waiting")
        #expect(thread.done[0].secondLine == "Let Ken in" && thread.done[0].isDone)
    }

    @Test func aDoneItemOffersNoActionsAndAnOpenItemOffersAtMostOnePrimaryAndOneSecondary() throws {
        let thread = try decode()
        #expect(thread.done[0].primary == nil && thread.done[0].secondary == nil)
        #expect(thread.open[1].primary?.key == "all" && thread.open[1].secondary == nil)
        #expect(thread.open.allSatisfy { $0.actions.count <= 2 })
    }

    @Test func theMomentShowsTheTimeTodayAndTheShortDateOtherwiseInTheViewersZone() throws {
        let zone = try #require(TimeZone(identifier: "America/Los_Angeles"))
        let at = try #require(VamoJSON.parseDate("2026-12-06T18:00:00Z"))
        let sameDay = try #require(VamoJSON.parseDate("2026-12-06T22:00:00Z"))
        let nextDay = try #require(VamoJSON.parseDate("2026-12-08T22:00:00Z"))
        #expect(TodoThreadLayout.moment(at, now: sameDay, timeZone: zone).contains("10:00"))
        #expect(TodoThreadLayout.moment(at, now: nextDay, timeZone: zone) == "Dec 6")
    }

    @Test func detailsResolveFromOpenOrDoneAndTheDoneTransitionIsRecognised() throws {
        let thread = try decode()
        #expect(TodoThreadLayout.detailTarget(open: thread.open, done: thread.done, id: "request:b1")?.isDone == true)
        #expect(TodoThreadLayout.detailTarget(open: thread.open, done: thread.done, id: "claim:o1")?.isDone == false)
        #expect(TodoThreadLayout.detailTarget(open: thread.open, done: thread.done, id: "missing") == nil)
        let after = thread.open.filter { $0.id != "claim:o1" }
        #expect(!TodoThreadLayout.doneAfter(open: after, done: thread.done, answered: "claim:o1"))
        #expect(TodoThreadLayout.doneAfter(open: [], done: thread.done, answered: "request:b1"))
    }

    @Test func theApprovedMockStringsAreUnchangedAndTheCommandsAreNamedForTheServer() {
        #expect(TodoThreadCopy.title == "To do" && TodoThreadCopy.open == "Open" && TodoThreadCopy.empty == "You’re all caught up." && TodoThreadCopy.noDone == "No completed items yet.")
        #expect(TodoThreadCopy.doneToggle(count: 3) == "Done (3)")
        #expect(Call<TodoThreadInput, TodoThread>.getTodoThread.operation.name == "getTodoThread" && Call<TodoItemInput, TodoThread.Item>.getTodoItem.operation.name == "getTodoItem")
        #expect(TodoThreadLayout.circleSize == 22)
    }
}

struct TodoThreadActionTests {
    private func action(key: String = "go", command: String? = "x.y", input: JSONValue? = .object(["id": .string("1")]), path: String? = nil, confirm: TodoList.Action.Confirm? = nil, request: TodoList.ActionRequest? = TodoList.ActionRequest(method: "POST", path: "/v1/things/1/do", body: .object(["id": .string("1")]))) throws -> TodoList.Action {
        var object: [String: JSONValue] = ["key": .string(key), "label": .string("L"), "style": .string("primary")]
        object["command"] = command.map { .string($0) } ?? .null
        object["input"] = input ?? .null
        if let request { object["request"] = .object(["method": .string(request.method), "path": .string(request.path), "body": request.body ?? .null]) } else { object["request"] = .null }
        object["path"] = path.map { .string($0) } ?? .null
        if let confirm { object["confirm"] = .object(["text": .string(confirm.text), "confirmLabel": .string(confirm.confirmLabel)]) } else { object["confirm"] = .null }
        let data = try JSONEncoder().encode(JSONValue.object(object))
        return try VamoJSON.decoder().decode(TodoList.Action.self, from: data)
    }

    @Test func aPathActionOpensTheItsPageBeforeAnythingElse() throws {
        let a = try action(command: "x.y", path: "/sessions/s9")
        #expect(TodoActionPlan.plan(a, confirmed: false) == .open(path: "/sessions/s9"))
    }

    @Test func anActionWithAConfirmationAsksFirstAndRunsOnlyAfterTheAnswer() throws {
        let c = try #require(try? JSONDecoder().decode(TodoList.Action.Confirm.self, from: Data(#"{"text":"Send a reminder?","confirmLabel":"Remind"}"#.utf8)))
        let a = try action(confirm: c)
        #expect(TodoActionPlan.plan(a, confirmed: false) == .confirm(c))
        #expect(TodoActionPlan.plan(a, confirmed: true) == .run(request: TodoList.ActionRequest(method: "POST", path: "/v1/things/1/do", body: .object(["id": .string("1")]))))
    }

    @Test func aRequestMessageRunsTheStartChatFlowAndAMissingCommandIsUnavailable() throws {
        let message = try action(key: "message", request: TodoList.ActionRequest(method: "POST", path: "/v1/threads", body: .object(["bookingId": .string("b1")])))
        #expect(TodoActionPlan.plan(message, confirmed: false) == .messageRequest)
        #expect(TodoActionPlan.plan(try action(command: nil, input: nil, request: nil), confirmed: false) == .unavailable)
        #expect(TodoActionPlan.plan(try action(input: nil), confirmed: false) == .run(request: TodoList.ActionRequest(method: "POST", path: "/v1/things/1/do", body: .object(["id": .string("1")]))))
        #expect(TodoActionPlan.plan(try action(input: nil, request: nil), confirmed: false) == .unavailable)
    }

    @Test func aCompletedItemReadsItsRealOutcomeAndAnOpenItemHasNone() throws {
        let thread = try VamoJSON.decoder().decode(TodoThread.self, from: Data(TodoThreadTests.wireForActions.utf8))
        #expect(TodoThreadOutcome.completionLine(for: "request:b1", in: thread) == "Let Ken in")
        #expect(TodoThreadOutcome.completionLine(for: "claim:o1", in: thread) == nil)
        let item = try #require(thread.open.first)
        #expect(TodoThreadOutcome.stillOpen(item, after: thread))
    }
}

struct TodoThreadRealServerTests {
    private func thread(_ text: String) throws -> TodoThread { try VamoJSON.decoder().decode(TodoThread.self, from: Data(text.utf8)) }
    private func item(_ text: String) throws -> TodoThread.Item { try VamoJSON.decoder().decode(TodoThread.Item.self, from: Data(text.utf8)) }

    @Test func aMovedClassSaysTheServersSentenceAndNotTheUsualDeadline() throws {
        func todo(_ state: String, done: Bool = false) throws -> TodoThread.Item {
            let change = MoveCardShownTests.dave271.replacingOccurrences(of: "\"state\":\"open\"", with: "\"state\":\"\(state)\"")
            return try item("""
            {"id":"move:chg_1","kind":"move_ok","title":"Junior Development for Noah","context":"","detail":"","at":"2026-12-01T18:00:00.000Z",
             "state":"\(done ? "done" : "open")","manual":false,"path":"/b/bkg_noah","actions":[],
             "rule":"Noah keeps the spot. If the new time doesn’t work, cancelling is free until it starts.","change":\(change)}
            """)
        }
        let usual = "free to cancel until Fri 3 PM."
        #expect(try todo("applied").moveTerms(usual) == "Noah keeps the spot. If the new time doesn’t work, cancelling is free until it starts.")
        #expect(try todo("applied", done: true).moveTerms(usual) == nil)
        #expect(try todo("open").moveTerms(usual) == "Free to cancel until Fri 3 PM.")
        #expect(try todo("ended").moveTerms(usual) == nil)
    }

    @Test func thePlayerThreadDecodesWithAnInviteAndAPaymentAndNoDoneHistory() throws {
        let t = try thread(TodoThreadRealFixtures.playerOpen)
        #expect(t.count == 2 && t.pinned.title == "To do" && t.pinned.count == 2 && t.pinned.preview == "Pay for Cardio" && t.pinned.at != nil)
        #expect(t.open.map(\.kind) == ["invite", "pay"] && t.done.isEmpty && t.history.days == 30 && t.history.limit == 50)
        #expect(t.open.allSatisfy { !$0.manual && !$0.isDone && $0.state == "open" && $0.outcome == nil && $0.completedAt == nil })
        #expect(t.open[0].primary?.key == "accept" && t.open[0].secondary?.key == "decline" && t.open[1].primary?.key == "pay" && t.open[1].secondary == nil)
    }

    @Test func theCoachThreadHasAClaimWithGotItAndRemindAndAnAttendanceWithTwoActions() throws {
        let t = try thread(TodoThreadRealFixtures.coachOpen)
        #expect(t.open.map(\.kind) == ["claim", "attendance"])
        #expect(t.open[0].primary?.key == "yes" && t.open[0].primary?.label == "Got it" && t.open[0].secondary?.key == "remind" && t.open[0].secondary?.command == "money.remind")
        #expect(t.open[1].primary?.key == "all" && t.open[1].secondary?.key == "mark")
        for item in t.open { if case .run = TodoActionPlan.plan(item.primary!, confirmed: false) {} else { Issue.record("primary of \(item.id) is not a run") } }
    }

    @Test func afterRemindTheClaimShowsItsPendingLineAndLosesRemind() throws {
        let t = try thread(TodoThreadRealFixtures.coachAfterRemind)
        let claim = try #require(t.open.first { $0.kind == "claim" })
        #expect(claim.pending == "Reminder sent to Dave · still waiting" && claim.secondLine == "Reminder sent to Dave · still waiting")
        #expect(claim.actions.map(\.key) == ["yes"] && claim.secondary == nil)
    }

    @Test func aDeclinedInviteMovesToDoneWithItsRealOutcomeAndThePinnedPreviewSaysSo() throws {
        let t = try thread(TodoThreadRealFixtures.playerAfterDecline)
        #expect(t.count == 1 && t.open.map(\.kind) == ["pay"])
        let done = try #require(t.done.first)
        #expect(done.isDone && done.outcome == "Declined the invite from Alex" && done.secondLine == "Declined the invite from Alex" && done.completedAt != nil && done.actions.isEmpty && done.primary == nil)
        #expect(t.pinned.preview == "Done · Declined the invite from Alex" && TodoThreadOutcome.completionLine(for: done.id, in: t) == "Declined the invite from Alex")
    }

    @Test func theEmptyThreadHasNoItemsAndTheNoTasksPreviewWithoutATime() throws {
        let t = try thread(TodoThreadRealFixtures.empty)
        #expect(t.count == 0 && t.open.isEmpty && t.done.isEmpty && t.pinned.count == 0 && t.pinned.preview == "No tasks yet" && t.pinned.at == nil)
    }

    @Test func todoItemReturnsTheSameShapeForAnOpenAndADoneItem() throws {
        let open = try item(TodoThreadRealFixtures.playerItemOpen)
        let done = try item(TodoThreadRealFixtures.playerItemDone)
        #expect(!open.isDone && open.primary != nil && !open.detail.isEmpty)
        #expect(done.isDone && done.outcome != nil && done.primary == nil && done.id == done.id)
    }

    @Test func theAccountCarriesTheChatBadgeAndNoCalendarBadgeAndTheDecoderStillReadsIt() throws {
        let decoded = try VamoJSON.decoder().decode(Account?.self, from: Data(TodoThreadRealFixtures.playerMe.utf8))
        let account = try #require(decoded)
        #expect(account.tabs?.first { $0.key == "calendar" }?.badge == nil)
        #expect(account.tabs?.first { $0.key == "chat" }?.badge == 1)
    }

    @Test func actionsKeepTheMethodChoices() throws {
        let action = try VamoJSON.decoder().decode(TodoList.Action.self, from: Data("""
        {"key":"iPaid","label":"I paid","style":"primary","command":"payments.markSent","methods":["venmo","zelle"],"defaultMethod":"venmo"}
        """.utf8))
        #expect(action.methods == ["venmo", "zelle"] && action.defaultMethod == "venmo")
        let plain = try VamoJSON.decoder().decode(TodoList.Action.self, from: Data("""
        {"key":"yes","label":"Got it","style":"primary"}
        """.utf8))
        #expect(plain.methods == nil && plain.defaultMethod == nil)
    }
}
