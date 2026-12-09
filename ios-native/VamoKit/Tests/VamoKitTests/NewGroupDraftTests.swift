import Foundation
import Testing
@testable import VamoKit

actor FakeGroupServer {
    private(set) var created: [NewGroupInput] = []
    private var script: [Result<NewGroupResult, APIError>]

    init(create: [Result<NewGroupResult, APIError>] = []) {
        self.script = create
    }

    func create(_ input: NewGroupInput) -> Result<NewGroupResult, APIError> {
        created.append(input)
        return script.isEmpty ? .success(NewGroupResult(threadId: "t-\(created.count)", created: true)) : script.removeFirst()
    }

    func requests() -> [NewGroupInput] { created }
}

struct NewGroupDraftTests {
    static let scope = NewGroupScope(userId: "u1", signInGeneration: 1)
    static let ann = AdultGroupPerson(userId: "ua", name: "Ann")
    static let bo = AdultGroupPerson(userId: "ub", name: "Bo")
    static let cy = AdultGroupPerson(userId: "uc", name: "Cy")
    static let roster = [ann, bo, cy]

    static func error(_ status: Int, code: String = "x", reason: String? = nil) -> APIError {
        APIError(code: code, message: "m", status: status, details: reason.map { .object(["reason": .string($0)]) })
    }
    static let network = APIError(code: "network", message: "offline", status: 0)

    static func ready(_ list: [AdultGroupPerson] = roster, scope: NewGroupScope = scope) -> NewGroupDraft {
        var draft = NewGroupDraft(scope: scope, requestId: "req-0000000000000001")
        draft.peopleLoaded(.success(list))
        return draft
    }

    static func named(_ picks: [String] = ["ub"], name: String = "Sat crew") -> NewGroupDraft {
        var draft = ready()
        for pick in picks { draft.toggle(pick) }
        draft.continueToName()
        draft.setName(name)
        return draft
    }

    final class Ids: @unchecked Sendable {
        var next = 1
        func make() -> String { next += 1; return "req-000000000000000\(next)" }
    }

    @Test func nothingIsSelectableBeforeThePeopleLoadAndZeroCannotContinue() {
        var draft = NewGroupDraft(scope: Self.scope, requestId: "r")
        draft.toggle("ua")
        #expect(draft.selectedCount == 0, "no selection while loading")
        draft.peopleLoaded(.success(Self.roster))
        #expect(!draft.canContinue, "zero selected cannot advance")
        draft.continueToName()
        #expect(draft.step == .picker, "still on the picker")
        draft.toggle("ua")
        #expect(draft.canContinue && draft.selectedCount == 1, "one selected can advance")
    }

    @Test func anUnknownIdIsIgnoredAndTheListIsDeduplicated() {
        var draft = NewGroupDraft(scope: Self.scope, requestId: "r")
        draft.peopleLoaded(.success([Self.ann, Self.ann, Self.bo]))
        draft.toggle("nobody")
        #expect(draft.people.map(\.userId) == ["ua", "ub"] && draft.selectedCount == 0, "deduplicated and nothing selected")
    }

    @Test func theSelectionStopsAtNinetyNine() {
        let many = (0..<120).map { AdultGroupPerson(userId: "u\($0)", name: "P\($0)") }
        var draft = Self.ready(many)
        for person in many { draft.toggle(person.userId) }
        #expect(draft.selectedCount == 99 && draft.atSelectionLimit, "99 is the cap with the creator making 100")
        draft.toggle("u0")
        #expect(draft.selectedCount == 98 && !draft.atSelectionLimit, "deselecting frees a slot")
    }

    @Test func anEmptyListIsAnExplicitStateAndOffersNoContinue() {
        let draft = Self.ready([])
        #expect(draft.isEmptyList && !draft.canContinue, "empty list state")
    }

    @Test func backKeepsTheSelectionAndTheNameDraft() {
        var draft = Self.named(["ua", "uc"], name: "  Friday  ")
        draft.back()
        #expect(draft.step == .picker && draft.selected == ["ua", "uc"] && draft.name == "  Friday  ", "back keeps both")
        draft.continueToName()
        #expect(draft.step == .name && draft.name == "  Friday  ", "continuing again preserves the draft")
    }

    @Test func createNeedsAValidNameAndNeverFiresOnNavigation() {
        var draft = Self.named(["ub"], name: "   ")
        #expect(!draft.canCreate, "a blank name cannot create")
        draft.setName(String(repeating: "x", count: 61))
        #expect(!draft.canCreate && draft.nameTooLong, "61 units cannot create")
        draft.setName("Ok")
        #expect(draft.canCreate, "a valid name can create")
        draft.back()
        draft.continueToName()
        #expect(draft.phase == .editing, "navigation never creates")
    }

    @Test func thePayloadHasTheTrimmedNameAndTheIdsInPickerOrderNotTapOrder() {
        var draft = Self.ready()
        draft.toggle("uc"); draft.toggle("ua")
        draft.continueToName()
        draft.setName("  Sat crew ")
        let ids = Ids()
        let payload = draft.beginCreate(newRequestId: ids.make)
        #expect(payload == NewGroupInput(requestId: "req-0000000000000001", name: "Sat crew", userIds: ["ua", "uc"]), "trimmed name, picker order, the draft's one request id")
    }

    @Test func aSecondTapWhileInFlightSendsNothing() async {
        var draft = Self.named()
        let server = FakeGroupServer()
        let ids = Ids()
        var sent = 0
        for _ in 0..<2 {
            if let payload = draft.beginCreate(newRequestId: ids.make) { sent += 1; _ = await server.create(payload) }
        }
        let requests = await server.requests()
        #expect(sent == 1 && requests.count == 1, "one in-flight request only")
    }

    @Test func aSuccessOpensTheThreadAndAReplayedCreatedFalseOpensIt_too() {
        for created in [true, false] {
            var draft = Self.named()
            let ids = Ids()
            _ = draft.beginCreate(newRequestId: ids.make)
            let outcome = draft.finish(.success(NewGroupResult(threadId: "t9", created: created)), current: Self.scope)
            #expect(outcome == .opened("t9") && draft.phase == .created("t9"), "opens the one thread")
        }
    }

    @Test func aDefiniteRefusalKeepsTheDraftEditableAndTheSameKeyForTheIdenticalPayload() async {
        var draft = Self.named()
        let server = FakeGroupServer(create: [.failure(Self.error(400, reason: "bad_shape")), .success(NewGroupResult(threadId: "t2", created: true))])
        let ids = Ids()
        guard let first = draft.beginCreate(newRequestId: ids.make) else {
            Issue.record("a valid draft must begin")
            return
        }
        let firstResult = await server.create(first)
        let outcome = draft.finish(firstResult, current: Self.scope)
        #expect(outcome == .failed(.invalid) && draft.phase == .editing, "editable after a definite refusal")
        #expect(draft.noticeText == AdultGroupCopy.refused, "the pinned refusal copy")
        let second = draft.beginCreate(newRequestId: ids.make)
        #expect(second?.requestId == first.requestId && second == first, "identical payload keeps the key")
        #expect(ids.next == 1, "no new key was generated")
    }

    @Test func aChangedPayloadAfterADefiniteRefusalTakesANewKey() {
        var draft = Self.named(["ub"])
        let ids = Ids()
        let first = draft.beginCreate(newRequestId: ids.make)
        _ = draft.finish(.failure(Self.error(400)), current: Self.scope)
        draft.setName("Different")
        let second = draft.beginCreate(newRequestId: ids.make)
        #expect(first?.requestId != second?.requestId && second?.name == "Different", "a changed name needs a new key")
    }

    @Test func requestReusedAndRequestClosedAlwaysRotateTheKey() {
        for reason in ["request_reused", "request_closed"] {
            var draft = Self.named()
            let ids = Ids()
            let first = draft.beginCreate(newRequestId: ids.make)
            let outcome = draft.finish(.failure(Self.error(409, reason: reason)), current: Self.scope)
            let copy = draft.noticeText
            let second = draft.beginCreate(newRequestId: ids.make)
            #expect(outcome == .failed(reason == "request_reused" ? .requestReused : .requestClosed) && copy == AdultGroupCopy.refused, "definite refusal copy")
            #expect(first?.requestId != second?.requestId && first?.userIds == second?.userIds, "a new key even for the same content")
        }
    }

    @Test func everyUnconfirmedOutcomeLocksTheDraftAndOnlyTheExplicitRetryResendsTheIdenticalPayload() async {
        let unknowns: [APIError] = [Self.network, APIError(code: "decoding", message: "x", status: 200), Self.error(500), Self.error(502), Self.error(504), Self.error(503), Self.error(503, reason: "other")]
        for unknown in unknowns {
            var draft = Self.named(["ua", "ub"])
            let server = FakeGroupServer(create: [.failure(unknown), .success(NewGroupResult(threadId: "tz", created: false))])
            let ids = Ids()
            guard let first = draft.beginCreate(newRequestId: ids.make) else {
                Issue.record("a valid draft must begin")
                continue
            }
            let firstResult = await server.create(first)
            let outcome = draft.finish(firstResult, current: Self.scope)
            #expect(outcome == .failed(.unconfirmed) && draft.isUncertain, "unknown outcome")
            #expect(draft.noticeText == AdultGroupCopy.unconfirmed, "the pinned unknown-outcome copy")
            draft.toggle("uc"); draft.setName("changed")
            #expect(draft.selected == ["ua", "ub"] && draft.name == "Sat crew", "selection and name are locked")
            let again = draft.beginCreate(newRequestId: ids.make)
            #expect(again == nil, "a fresh Create is not offered")
            guard let retry = draft.retryUncertain() else {
                Issue.record("an uncertain draft must offer a retry")
                continue
            }
            let retryResult = await server.create(retry)
            let done = draft.finish(retryResult, current: Self.scope)
            let requests = await server.requests()
            #expect(retry == first && requests == [first, first], "the explicit retry is byte-identical with the same key")
            #expect(done == .opened("tz") && ids.next == 1, "reconciled with no new key")
        }
    }

    @Test func aKnownBusyRollbackIsTheOnlyRefusalThatMaySayNothingWasCreated() {
        var draft = Self.named()
        let ids = Ids()
        let first = draft.beginCreate(newRequestId: ids.make)
        let outcome = draft.finish(.failure(Self.error(503, reason: "adult_groups_busy")), current: Self.scope)
        #expect(outcome == .failed(.busy) && draft.phase == .editing, "editable, not uncertain")
        let second = draft.beginCreate(newRequestId: ids.make)
        #expect(second == first, "the same key and payload, a safe immediate retry")
    }

    @Test func aGenericNotFoundSendsTheUserBackToReviewTheSelection() {
        var draft = Self.named(["ua", "ub"])
        let ids = Ids()
        let first = draft.beginCreate(newRequestId: ids.make)
        let outcome = draft.finish(.failure(Self.error(404)), current: Self.scope)
        #expect(outcome == .failed(.notFound) && draft.step == .picker && draft.needsReview, "back on the picker, review required")
        #expect(draft.noticeText == AdultGroupCopy.selectionGone, "the pinned selection copy")
        draft.toggle("uc")
        #expect(!draft.canContinue && !draft.canCreate, "no resubmit until the list is refreshed")
        draft.peopleLoaded(.success([Self.ann, Self.cy]))
        #expect(draft.selected == ["ua"] && !draft.needsReview, "a refreshed list drops the missing person")
        draft.continueToName()
        draft.setName("Sat crew")
        let second = draft.beginCreate(newRequestId: ids.make)
        #expect(second?.userIds == ["ua"] && second?.requestId != first?.requestId, "a changed set takes a new key")
    }

    @Test func aRefreshThatDropsASelectedPersonRequiresReview() {
        var draft = Self.named(["ua", "ub"])
        draft.back()
        draft.peopleLoaded(.success([Self.ann]))
        #expect(draft.step == .picker && draft.selected == ["ua"] && draft.noticeText == AdultGroupCopy.selectionGone, "review required after a dropped selection")
    }

    @Test func unavailableIsADefiniteRefusalWithoutRetry() {
        var draft = Self.named()
        let ids = Ids()
        _ = draft.beginCreate(newRequestId: ids.make)
        let outcome = draft.finish(.failure(Self.error(403, reason: "adult_groups_unavailable")), current: Self.scope)
        #expect(outcome == .failed(.unavailable) && draft.phase == .editing && !draft.isUncertain, "not an unknown outcome")
        #expect(draft.noticeText == "New groups aren’t available right now.", "the pinned copy")
        var gone = NewGroupDraft(scope: Self.scope, requestId: "r")
        gone.peopleLoaded(.failure(Self.error(403, reason: "adult_groups_unavailable")))
        #expect(gone.load == .unavailable, "discovery 403 marks the feature unavailable")
        var failed = NewGroupDraft(scope: Self.scope, requestId: "r")
        failed.peopleLoaded(.failure(Self.network))
        #expect(failed.load == .failed, "a network failure is a load failure")
    }

    @Test func setupRequiredFullAndRateLimitedAreDefiniteAndKeepTheDraft() {
        let cases: [(APIError, AdultGroupFailure, String)] = [
            (Self.error(403, reason: "setup_required"), .setupRequired, AdultGroupCopy.setupRequired),
            (Self.error(400, reason: "group_full"), .full, AdultGroupCopy.full),
            (Self.error(429), .rateLimited, AdultGroupCopy.rateLimited),
        ]
        for (error, failure, copy) in cases {
            var draft = Self.named()
            let ids = Ids()
            _ = draft.beginCreate(newRequestId: ids.make)
            let outcome = draft.finish(.failure(error), current: Self.scope)
            #expect(outcome == .failed(failure) && draft.phase == .editing && draft.noticeText == copy && draft.name == "Sat crew", "definite refusal keeps the draft")
        }
    }

    @Test func aResultForAnotherAccountOrSignInIsDroppedAndOpensNothing() {
        let others = [NewGroupScope(userId: "u2", signInGeneration: 1), NewGroupScope(userId: "u1", signInGeneration: 2), NewGroupScope(userId: nil, signInGeneration: 1)]
        for current in others {
            var draft = Self.named()
            let ids = Ids()
            _ = draft.beginCreate(newRequestId: ids.make)
            let outcome = draft.finish(.success(NewGroupResult(threadId: "t", created: true)), current: current)
            #expect(outcome == .abandoned && draft.phase == .cancelled, "bound to the originating account")
        }
        let live = NewGroupScope.live(userId: "u1", signInGeneration: 2, confirmedGeneration: 1)
        #expect(live.userId == nil && !Self.scope.accepts(live), "an unconfirmed generation accepts nothing")
    }

    @Test func cancelBeforeCreateSendsNothingAndCancelWhileInFlightNeverOpensTheThread() async {
        var draft = Self.named()
        let server = FakeGroupServer()
        draft.cancel()
        let none = draft.beginCreate(newRequestId: Ids().make)
        let before = await server.requests()
        #expect(none == nil && before.isEmpty && draft.phase == .cancelled, "cancel before Create sends no request")
        var flying = Self.named()
        let ids = Ids()
        _ = flying.beginCreate(newRequestId: ids.make)
        flying.cancel()
        let outcome = flying.finish(.success(NewGroupResult(threadId: "t", created: true)), current: Self.scope)
        #expect(outcome == .abandoned, "a late success after Cancel does not navigate")
    }

    @Test func aLateOrDuplicateResultIsIgnored() {
        var draft = Self.named()
        let early = draft.finish(.success(NewGroupResult(threadId: "t", created: true)), current: Self.scope)
        #expect(early == .ignored && draft.phase == .editing, "no request in flight")
        let ids = Ids()
        _ = draft.beginCreate(newRequestId: ids.make)
        _ = draft.finish(.success(NewGroupResult(threadId: "t", created: true)), current: Self.scope)
        let again = draft.finish(.success(NewGroupResult(threadId: "t2", created: true)), current: Self.scope)
        #expect(again == .ignored && draft.phase == .created("t"), "a second result never reopens")
    }

    @Test func aPeopleRefreshWhileLockedChangesNothing() {
        var draft = Self.named(["ua"])
        let ids = Ids()
        _ = draft.beginCreate(newRequestId: ids.make)
        draft.peopleLoaded(.success([Self.bo]))
        #expect(draft.selected == ["ua"] && draft.people.count == 3, "the submitted draft is frozen")
    }

    @Test func backIsRefusedWhileInFlightButAllowedWhenUncertain() {
        var draft = Self.named()
        let ids = Ids()
        _ = draft.beginCreate(newRequestId: ids.make)
        draft.back()
        #expect(draft.step == .name, "no Back while Create is in flight")
        _ = draft.finish(.failure(Self.network), current: Self.scope)
        draft.back()
        #expect(draft.step == .picker && draft.isUncertain && draft.selected == ["ub"], "Back shows the locked draft without changing it")
    }

    @Test func theIdsFollowThePickerListEvenWhenTheyAreNotAlphabetical() {
        let zed = AdultGroupPerson(userId: "z1", name: "Ann")
        let abe = AdultGroupPerson(userId: "a1", name: "Bo")
        var draft = Self.ready([zed, abe])
        draft.toggle("a1"); draft.toggle("z1")
        draft.continueToName()
        draft.setName("G")
        let payload = draft.beginCreate(newRequestId: Ids().make)
        #expect(payload?.userIds == ["z1", "a1"], "list order, not tap order and not id order")
    }

    @Test func aRotatedKeyDoesNotRotateAgainForTheNextIdenticalAttempt() {
        var draft = Self.named()
        let ids = Ids()
        _ = draft.beginCreate(newRequestId: ids.make)
        _ = draft.finish(.failure(Self.error(409, reason: "request_reused")), current: Self.scope)
        let second = draft.beginCreate(newRequestId: ids.make)
        _ = draft.finish(.failure(Self.error(400)), current: Self.scope)
        let third = draft.beginCreate(newRequestId: ids.make)
        #expect(second == third && ids.next == 2, "after one rotation the identical retry keeps the new key")
    }

    @Test func aCancelAfterASuccessKeepsTheCreatedState() {
        var draft = Self.named()
        _ = draft.beginCreate(newRequestId: Ids().make)
        _ = draft.finish(.success(NewGroupResult(threadId: "t", created: true)), current: Self.scope)
        draft.cancel()
        #expect(draft.phase == .created("t"), "cancel never undoes a finished create")
    }

    @Test func aRetryTakenTwiceWhileInFlightIsRefused() {
        var draft = Self.named()
        _ = draft.beginCreate(newRequestId: Ids().make)
        _ = draft.finish(.failure(Self.network), current: Self.scope)
        let first = draft.retryUncertain()
        let second = draft.retryUncertain()
        #expect(first != nil && second == nil && draft.isCreating, "one retry in flight at a time")
    }

    @Test func aLockedDraftIgnoresEditsOnTheListToo() {
        var draft = Self.named(["ua"])
        _ = draft.beginCreate(newRequestId: Ids().make)
        _ = draft.finish(.failure(Self.network), current: Self.scope)
        draft.back()
        draft.toggle("ub")
        #expect(draft.selected == ["ua"] && draft.isUncertain, "no toggle while locked")
        #expect(!draft.canContinue, "no Continue while locked")
        draft.continueToName()
        #expect(draft.step == .picker, "continue is refused while locked")
    }

    @Test func theNameStepDoesNotTakeToggles() {
        var draft = Self.named(["ua"])
        draft.toggle("ub")
        #expect(draft.selected == ["ua"], "the selection changes only on the picker")
    }

    @Test func aFailedRefreshStopsSelectionAndCreation() {
        var draft = Self.ready()
        draft.toggle("ua")
        draft.peopleLoaded(.failure(Self.network))
        draft.toggle("ub")
        #expect(draft.load == .failed && draft.selected == ["ua"] && !draft.canContinue, "a failed load blocks the list")
        var named = Self.named(["ua"])
        named.peopleLoaded(.failure(Self.network))
        #expect(!named.canCreate, "a failed load blocks Create")
    }

    @Test func createIsRefusedOffTheNameStep() {
        var draft = Self.named(["ua"])
        draft.back()
        #expect(draft.nameValid && !draft.selected.isEmpty && !draft.canCreate, "Create exists only on the name step")
        let none = draft.beginCreate(newRequestId: Ids().make)
        #expect(none == nil, "nothing is sent from the picker")
    }

    @Test func aNoticeClearsWhenTheUserEdits() {
        var draft = Self.named(["ua", "ub"])
        draft.peopleLoaded(.success([Self.ann]))
        #expect(draft.noticeText == AdultGroupCopy.selectionGone, "notice shown after a dropped selection")
        draft.toggle("ua")
        #expect(draft.noticeText == nil, "a toggle clears the notice")
        var named = Self.named()
        _ = named.beginCreate(newRequestId: Ids().make)
        _ = named.finish(.failure(Self.error(400)), current: Self.scope)
        #expect(named.noticeText == AdultGroupCopy.refused, "refusal notice")
        named.setName("Other")
        #expect(named.noticeText == nil, "typing clears the notice")
    }

    @Test func aRefreshThatDropsASelectionOnTheNameStepReturnsToThePicker() {
        var draft = Self.named(["ua", "ub"])
        draft.peopleLoaded(.success([Self.ann]))
        #expect(draft.step == .picker && draft.selected == ["ua"], "back on the picker to review")
    }

    @Test func aMissingUserNeverMatchesAMissingUser() {
        let none = NewGroupScope(userId: nil, signInGeneration: 1)
        #expect(!none.accepts(NewGroupScope(userId: nil, signInGeneration: 1)), "no user, no acceptance")
        #expect(Self.scope.accepts(NewGroupScope(userId: "u1", signInGeneration: 1)), "the same user and generation")
    }

    @Test func aSupersededSendWasNeverSentSoTheDraftStaysEditableWithTheSameKey() {
        var draft = Self.named()
        let ids = Ids()
        let first = draft.beginCreate(newRequestId: ids.make)
        let outcome = draft.finish(.failure(APIError.superseded), current: Self.scope)
        #expect(outcome == .notSent && draft.phase == .editing && draft.noticeText == nil && !draft.isUncertain, "not sent, no notice")
        let second = draft.beginCreate(newRequestId: ids.make)
        #expect(second == first, "same payload and key")
    }

    @Test func aFixedDraftStartsOnTheNameStepWithItsMembersAndCreatesWithoutAPeopleLoad() {
        var draft = NewGroupDraft(scope: Self.scope, requestId: "req-fixed", fixedUserIds: ["u9", "u7"])
        #expect(draft.fixed && draft.step == .name && draft.selected == ["u9", "u7"], "preselected members, name step, no picker")
        draft.setName("Sat crew")
        #expect(draft.canCreate, "name plus fixed members can create with no people load")
        let payload = draft.beginCreate(newRequestId: { "req-other" })
        #expect(payload == NewGroupInput(requestId: "req-fixed", name: "Sat crew", userIds: ["u7", "u9"]), "fixed ids sorted into the payload under the original key")
        draft.back()
        #expect(draft.step == .name, "no picker to go back to")
    }

    @Test func aFixedDraftStaysOnTheNameStepWhenAMemberIsRefused() {
        var draft = NewGroupDraft(scope: Self.scope, requestId: "req-fixed", fixedUserIds: ["u9"])
        draft.setName("Sat crew")
        _ = draft.beginCreate(newRequestId: { "req-other" })
        let outcome = draft.finish(.failure(Self.error(404, code: "not_found")), current: Self.scope)
        #expect(outcome == .failed(.notFound) && draft.step == .name, "refused members stay on the name step")
    }
}
