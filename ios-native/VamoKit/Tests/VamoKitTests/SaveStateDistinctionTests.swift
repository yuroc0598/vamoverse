import Testing
@testable import VamoKit

/// Pins the three different things a value can be while an account setting is being saved, so a later change cannot blur them:
/// pending (a write is in flight), failed (the server refused it, or a read proved it was not applied) and unconfirmed (the outcome is unknown).
struct SaveStateDistinctionTests {
    @Test func aPendingSwitchShowsTheRequestedValueAndRefusesEveryOtherInput() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        #expect(choice.shown == true && choice.isSaving && choice.confirmed == false)
        let second = choice.begin(false)
        #expect(second == nil, "no second write while one is in flight")
        choice.sync(false)
        #expect(choice.shown == true && choice.confirmed == false, "a fresh read never overwrites a write in flight")
        choice.discard(token + 1)
        #expect(choice.isSaving, "a stale token changes nothing")
    }

    @Test func aFailedSwitchGoesBackToTheLastConfirmedValueAndNeverResendsItself() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.discard(token)
        #expect(choice.shown == false && choice.confirmed == false && !choice.isSaving)
        let same = choice.begin(false)
        #expect(same == nil, "the confirmed value is not a change")
        let deliberate = choice.begin(true)
        #expect(deliberate != nil, "only a deliberate new tap sends again")
    }

    @Test func aSettledSwitchAdoptsTheValueTheServerReportedNotTheOneRequested() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.settle(token, with: false)
        #expect(choice.shown == false && choice.confirmed == false && !choice.isSaving)
    }

    @Test func aPendingTextWriteIsOneAtATimeAndRecordsWhatWasSubmitted() throws {
        var save = TextAutosave(saved: "Alex")
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        #expect(save.isWriting && save.submitted == "Alexander" && save.saved == "Alex" && save.unconfirmed == nil)
        let second = save.begin("Alexa")
        #expect(second == nil)
        save.adopt("Server")
        #expect(save.saved == "Alex" && save.isWriting, "a read never overwrites a write in flight")
        let acknowledged = save.acknowledge(send.token, canonical: "Alexander")
        #expect(acknowledged)
        #expect(save.saved == "Alexander" && save.submitted == nil)
    }

    @Test func aFailedTextWriteKeepsTheOldSavedValueAndLeavesNothingUnconfirmed() throws {
        var save = TextAutosave(saved: "Alex")
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        let rejected = save.reject(send.token)
        #expect(rejected)
        #expect(save.saved == "Alex" && save.unconfirmed == nil && save.submitted == nil && !save.isWriting)
        let retry = save.begin("Alexander")
        #expect(retry != nil, "a definite refusal may be tried again on the next deliberate blur")
    }

    @Test func anUnconfirmedTextWriteIsNeitherSavedNorFailedAndIsNeverSentAgainOnItsOwn() throws {
        var save = TextAutosave(saved: "Alex")
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        let left = save.leaveUnconfirmed(send.token)
        #expect(left)
        #expect(save.saved == "Alex" && save.unconfirmed == "Alexander" && save.submitted == nil && !save.isWriting)
        let same = save.begin("Alexander")
        #expect(same == nil, "the same ambiguous text is not replayed")
        let newerSend = save.begin("Alexandra")
        let newer = try #require(newerSend, "a newer draft is a deliberate write and is never lost")
        #expect(newer.value == "Alexandra")
    }
}
