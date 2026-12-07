import Testing
@testable import VamoKit

struct SaveResolutionTests {
    @Test func anUnknownSwitchOutcomeStaysVisiblyUnconfirmedAtTheRequestedValueAndIsNotSavingOrFailed() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.markUnconfirmed(token)
        #expect(choice.shown == true && choice.confirmed == false && choice.unconfirmed == true)
        #expect(choice.isUnconfirmed && !choice.isSaving)
        let stale = choice.begin(true)
        #expect(stale == nil, "the unknown value is not sent again on its own")
    }

    @Test func aDeliberateTapOnAnUnconfirmedSwitchSendsTheOppositeValueEvenWhenItEqualsTheConfirmedOne() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let first = try #require(began)
        choice.markUnconfirmed(first)
        let backToConfirmed = choice.begin(false)
        let second = try #require(backToConfirmed, "shown is true, so tapping to false is a real change")
        #expect(choice.shown == false && choice.isSaving && !choice.isUnconfirmed)
        let finished = choice.finish(second, success: true)
        #expect(finished == false)
        #expect(choice.confirmed == false && choice.unconfirmed == nil && !choice.isUnconfirmed)
    }

    @Test func aFailedWriteOverAnUnconfirmedValueGoesBackToThatUnconfirmedValueNotTheConfirmedOne() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let first = try #require(began)
        choice.markUnconfirmed(first)
        let next = choice.begin(false)
        let second = try #require(next)
        choice.discard(second)
        #expect(choice.shown == true && choice.isUnconfirmed && !choice.isSaving)
    }

    @Test func aLaterAuthoritativeReadResolvesTheUnconfirmedValueAsConfirmedOrRejected() throws {
        var applied = OptimisticChoice(confirmed: false)
        let a = applied.begin(true)
        let appliedToken = try #require(a)
        applied.markUnconfirmed(appliedToken)
        let confirmed = applied.sync(true)
        #expect(confirmed == .confirmed)
        #expect(applied.shown == true && applied.confirmed == true && applied.unconfirmed == nil)

        var missed = OptimisticChoice(confirmed: false)
        let m = missed.begin(true)
        let missedToken = try #require(m)
        missed.markUnconfirmed(missedToken)
        let rejected = missed.sync(false)
        #expect(rejected == .rejected, "the same value as before the write still resolves the guess")
        #expect(missed.shown == false && missed.confirmed == false && missed.unconfirmed == nil)
    }

    @Test func aReadWithNothingUnconfirmedOrAWriteInFlightResolvesNothing() throws {
        var idle = OptimisticChoice(confirmed: false)
        let none = idle.sync(true)
        #expect(none == .none && idle.confirmed == true)
        var pending = OptimisticChoice(confirmed: false)
        let began = pending.begin(true)
        _ = try #require(began)
        let ignored = pending.sync(false)
        #expect(ignored == .none && pending.isSaving && pending.shown == true)
    }

    @Test func aSuccessfulOrSettledWriteClearsTheUnconfirmedValue() throws {
        var finished = OptimisticChoice(confirmed: false)
        let a = finished.begin(true)
        let first = try #require(a)
        finished.markUnconfirmed(first)
        let b = finished.begin(false)
        let second = try #require(b)
        finished.finish(second, success: true)
        #expect(finished.unconfirmed == nil && finished.confirmed == false)

        var settled = OptimisticChoice(confirmed: false)
        let c = settled.begin(true)
        let third = try #require(c)
        settled.markUnconfirmed(third)
        let d = settled.begin(false)
        let fourth = try #require(d)
        settled.settle(fourth, with: true)
        #expect(settled.unconfirmed == nil && settled.confirmed == true && settled.shown == true)
    }

    @Test func aStaleTokenCannotMarkAnythingUnconfirmed() throws {
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.markUnconfirmed(token + 1)
        #expect(choice.isSaving && choice.unconfirmed == nil)
        choice.markUnconfirmed(token)
        choice.markUnconfirmed(token)
        #expect(choice.unconfirmed == true && !choice.isSaving)
    }

    @Test func aTextReadResolvesAnUnconfirmedGuessAndReportsWhatItDecided() throws {
        var applied = TextAutosave(saved: "Alex")
        let a = applied.begin("Alexander")
        let first = try #require(a)
        let left = applied.leaveUnconfirmed(first.token)
        #expect(left)
        let confirmed = applied.adopt("Alexander")
        #expect(confirmed == .confirmed && applied.saved == "Alexander" && applied.unconfirmed == nil)

        var missed = TextAutosave(saved: "Alex")
        let b = missed.begin("Alexander")
        let second = try #require(b)
        let missedLeft = missed.leaveUnconfirmed(second.token)
        #expect(missedLeft)
        let rejected = missed.adopt("Alex")
        #expect(rejected == .rejected && missed.saved == "Alex" && missed.unconfirmed == nil)

        var clean = TextAutosave(saved: "Alex")
        let nothing = clean.adopt("Server")
        #expect(nothing == .none && clean.saved == "Server")

        var writing = TextAutosave(saved: "Alex")
        let c = writing.begin("Alexander")
        _ = try #require(c)
        let ignored = writing.adopt("Server")
        #expect(ignored == .none && writing.saved == "Alex" && writing.isWriting)
    }

    @Test func aLaterDifferentGuessDoesNotLoseTheNewerDraftWhenAnOlderOneIsResolved() throws {
        var save = TextAutosave(saved: "Alex")
        let a = save.begin("Alexander")
        let first = try #require(a)
        let left = save.leaveUnconfirmed(first.token)
        #expect(left)
        let b = save.begin("Alexandra")
        let second = try #require(b, "a newer draft is its own deliberate write")
        let acknowledged = save.acknowledge(second.token, canonical: "Alexandra")
        #expect(acknowledged)
        #expect(save.saved == "Alexandra" && save.unconfirmed == nil)
        let resolved = save.adopt("Alexandra")
        #expect(resolved == .none)
    }
}
