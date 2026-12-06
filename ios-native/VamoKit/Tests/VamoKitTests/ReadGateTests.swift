import Testing
@testable import VamoKit

/// Behavioural pins for R1: reads are ordered by when they were ISSUED, and a read issued before a write settled can never adopt or resolve that write.
/// The Profile tests drive TextAutosave and the Notifications tests drive OptimisticChoice exactly the way the two screens do (admit once per finished
/// read, then mayApply per field or channel, then the model), including reads that finish out of order.
struct ReadGateTests {
    private enum Key: Hashable, Sendable { case name, email }

    @Test func aFinishedReadIsAdmittedOnlyWhenNewerThanEveryAppliedRead() {
        var gate = ReadGate<Key>(applied: 1)
        #expect(gate.admit(3), "issued later, finished first")
        #expect(!gate.admit(2), "issued earlier, finished later: dropped")
        #expect(!gate.admit(3), "the same read twice is not new")
        #expect(gate.admit(4))
        #expect(gate.applied == 4)
    }

    @Test func aWriteBoundaryOnlyLetsLaterReadsTouchThatKeyAndOnlyThatKey() {
        var gate = ReadGate<Key>(applied: 0)
        gate.settle(.name, issued: 5)
        #expect(!gate.mayApply(5, to: .name) && !gate.mayApply(1, to: .name))
        #expect(gate.mayApply(6, to: .name))
        #expect(gate.mayApply(1, to: .email), "an untouched key is not held back")
        gate.settle(.name, issued: 3)
        #expect(!gate.mayApply(5, to: .name), "a boundary never moves backwards")
    }

    // ---- Profile text

    @Test func aReadIssuedBeforeASavedWriteFinishingAfterItsReloadCannotRevertTheSavedValue() throws {
        var gate = ReadGate<Key>(applied: 1)
        var save = TextAutosave(saved: "Alex")
        let r2 = 2
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        let ack = save.acknowledge(send.token, canonical: send.value)
        #expect(ack)
        gate.settle(.name, issued: r2)
        let r3 = 3
        #expect(gate.admit(r3))
        let fresh = save.apply(read: "Alexander", draft: "Alexander", allowed: gate.mayApply(r3, to: .name))
        #expect(fresh.replaceDraft == nil && save.saved == "Alexander")
        #expect(!gate.admit(r2), "the pre-write read finishes last and is dropped whole")
        #expect(save.saved == "Alexander")
    }

    @Test func aPreWriteReadFinishingBeforeTheReloadStillCannotRevertTheSavedValueOrTheDraft() throws {
        var gate = ReadGate<Key>(applied: 1)
        var save = TextAutosave(saved: "Alex")
        let r2 = 2
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        let ack = save.acknowledge(send.token, canonical: send.value)
        #expect(ack)
        gate.settle(.name, issued: r2)
        #expect(gate.admit(r2), "nothing newer has finished yet, so the read itself is admitted")
        let effect = save.apply(read: "Alex", draft: "Alexander", allowed: gate.mayApply(r2, to: .name))
        #expect(effect == TextReadEffect(replaceDraft: nil, note: .keep), "but it may not touch the field it predates")
        #expect(save.saved == "Alexander" && save.unconfirmed == nil)
    }

    @Test func aReadIssuedBeforeAnUncertainWriteCannotResolveItButALaterReadCan() throws {
        var gate = ReadGate<Key>(applied: 1)
        var save = TextAutosave(saved: "Alex")
        let r2 = 2
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        let left = save.leaveUnconfirmed(send.token)
        #expect(left)
        gate.settle(.name, issued: r2)
        #expect(gate.admit(r2))
        let early = save.apply(read: "Alex", draft: "Alexander", allowed: gate.mayApply(r2, to: .name))
        #expect(early.note == .keep && early.replaceDraft == nil && save.unconfirmed == "Alexander", "a stale read does not say the write didn't go through")
        let r3 = 3
        #expect(gate.admit(r3))
        let later = save.apply(read: "Alexander", draft: "Alexander", allowed: gate.mayApply(r3, to: .name))
        #expect(later.note == .saved && later.replaceDraft == "Alexander" && save.saved == "Alexander" && save.unconfirmed == nil)
    }

    @Test func aLaterReadStillResolvesARejectedGuessAndNeverTouchesANewerDraft() throws {
        var gate = ReadGate<Key>(applied: 1)
        var save = TextAutosave(saved: "Alex")
        let sent = save.begin("Alexander")
        let send = try #require(sent)
        let left = save.leaveUnconfirmed(send.token)
        #expect(left)
        gate.settle(.name, issued: 2)
        #expect(gate.admit(3))
        let effect = save.apply(read: "Alex", draft: "Alexandra", allowed: gate.mayApply(3, to: .name))
        #expect(effect == TextReadEffect(replaceDraft: nil, note: .clear), "the guess is dropped, the newer draft is kept and its stale note is cleared")
        #expect(save.saved == "Alex" && save.unconfirmed == nil)
    }

    @Test func aReadWhileAWriteIsInFlightChangesNothing() throws {
        var gate = ReadGate<Key>(applied: 1)
        var save = TextAutosave(saved: "Alex")
        let sent = save.begin("Alexander")
        _ = try #require(sent)
        #expect(gate.admit(2))
        let effect = save.apply(read: "Server", draft: "Alexander", allowed: gate.mayApply(2, to: .name))
        #expect(effect == TextReadEffect(replaceDraft: nil, note: .keep) && save.saved == "Alex" && save.isWriting)
    }

    @Test func aFieldNeverWrittenStillAdoptsALaterServerChange() {
        var gate = ReadGate<Key>(applied: 1)
        var save = TextAutosave(saved: "a@b.co")
        gate.settle(.name, issued: 4)
        #expect(gate.admit(5))
        let effect = save.apply(read: "new@b.co", draft: "a@b.co", allowed: gate.mayApply(5, to: .email))
        #expect(effect.replaceDraft == "new@b.co" && save.saved == "new@b.co")
    }

    // ---- Notifications

    @Test func aSwitchReadIssuedBeforeAConfirmedWriteCannotFlipItBack() throws {
        var gate = ReadGate<Key>(applied: 1)
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.finish(token, success: true)
        gate.settle(.email, issued: 2)
        #expect(gate.admit(3))
        let fresh = choice.sync(true, allowed: gate.mayApply(3, to: .email))
        #expect(fresh == .none && choice.shown == true && choice.confirmed == true)
        #expect(!gate.admit(2), "the pre-write read finishes last and is dropped")
        #expect(choice.shown == true)
        var early = choice
        let stale = early.sync(false, allowed: gate.mayApply(2, to: .email))
        #expect(stale == .none && early.confirmed == true, "even if it were admitted it may not touch the channel")
    }

    @Test func aSwitchReadIssuedBeforeAnUncertainWriteCannotResolveItAsRejected() throws {
        var gate = ReadGate<Key>(applied: 1)
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.markUnconfirmed(token)
        gate.settle(.email, issued: 2)
        #expect(gate.admit(2))
        let early = choice.sync(false, allowed: gate.mayApply(2, to: .email))
        #expect(early == .none && choice.isUnconfirmed && choice.shown == true, "still visibly unconfirmed")
        #expect(gate.admit(3))
        let later = choice.sync(true, allowed: gate.mayApply(3, to: .email))
        #expect(later == .confirmed && choice.confirmed == true && choice.unconfirmed == nil)
    }

    @Test func aLaterReadStillRejectsAnUnconfirmedSwitchThatWasNotApplied() throws {
        var gate = ReadGate<Key>(applied: 1)
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        let token = try #require(began)
        choice.markUnconfirmed(token)
        gate.settle(.email, issued: 2)
        #expect(gate.admit(3))
        let later = choice.sync(false, allowed: gate.mayApply(3, to: .email))
        #expect(later == .rejected && choice.shown == false && !choice.isUnconfirmed)
    }

    @Test func aSwitchWithAWriteInFlightIgnoresAnyRead() throws {
        var gate = ReadGate<Key>(applied: 1)
        var choice = OptimisticChoice(confirmed: false)
        let began = choice.begin(true)
        _ = try #require(began)
        #expect(gate.admit(2))
        let ignored = choice.sync(false, allowed: gate.mayApply(2, to: .email))
        #expect(ignored == .none && choice.isSaving && choice.shown == true)
    }

    @Test func theDefaultSyncStillBehavesLikeBeforeForTheOtherRows() {
        var choice = OptimisticChoice(confirmed: false)
        let result = choice.sync(true)
        #expect(result == .none && choice.confirmed == true)
    }
}
