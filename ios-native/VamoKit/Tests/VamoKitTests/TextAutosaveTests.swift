import Testing
@testable import VamoKit

struct TextAutosaveTests {
    @Test func aChangedValueIsSentOnceAndNothingElseGoesOutWhileItIsInFlight() throws {
        var save = TextAutosave(saved: "Alex")
        let unchanged = save.begin("Alex")
        #expect(unchanged == nil)
        let firstSend = save.begin("Alexander")
        let first = try #require(firstSend)
        #expect(first.value == "Alexander" && save.isWriting && save.submitted == "Alexander")
        let second = save.begin("Alexandra")
        #expect(second == nil, "one write in flight per field")
        let again = save.begin("Alexander")
        #expect(again == nil)
    }

    @Test func successRecordsTheSubmittedValueNotTheNewerDraftAndTheNewerDraftIsSentNext() throws {
        var save = TextAutosave(saved: "Alex")
        let firstSend = save.begin("Alexander")
        let first = try #require(firstSend)
        let during = save.begin("Alexa")
        #expect(during == nil)
        let acknowledged = save.acknowledge(first.token, canonical: first.value)
        #expect(acknowledged)
        #expect(save.saved == "Alexander" && !save.isWriting && save.submitted == nil)
        let nextSend = save.begin("Alexa")
        let next = try #require(nextSend, "a draft typed during the write is still pending and goes out next")
        #expect(next.value == "Alexa" && next.token != first.token)
        let resend = save.begin("Alexander")
        #expect(resend == nil, "the saved value is never sent again")
    }

    @Test func aDefiniteFailureKeepsTheOldSavedValueAndAllowsADeliberateRetryOfTheSameText() throws {
        var save = TextAutosave(saved: "Alex")
        let firstSend = save.begin("Alexander")
        let first = try #require(firstSend)
        let rejected = save.reject(first.token)
        #expect(rejected)
        #expect(save.saved == "Alex" && !save.isWriting)
        let retry = save.begin("Alexander")
        #expect(retry != nil)
    }

    @Test func anAmbiguousOutcomeIsNeverReplayedButADifferentValueOrAFreshReadMoves() throws {
        var save = TextAutosave(saved: "Alex")
        let firstSend = save.begin("Alexander")
        let first = try #require(firstSend)
        let left = save.leaveUnconfirmed(first.token)
        #expect(left)
        #expect(save.unconfirmed == "Alexander" && save.saved == "Alex" && !save.isWriting)
        let same = save.begin("Alexander")
        #expect(same == nil, "the ambiguous value is not sent again on its own")
        let different = save.begin("Alexa")
        #expect(different != nil, "a different draft is a new, deliberate write")

        var other = TextAutosave(saved: "Alex")
        let otherSend = other.begin("Alexander")
        let ticket = try #require(otherSend)
        let otherLeft = other.leaveUnconfirmed(ticket.token)
        #expect(otherLeft)
        other.adopt("Alexander")
        #expect(other.saved == "Alexander" && other.unconfirmed == nil)

        var applied = TextAutosave(saved: "Alex")
        let missedSend = applied.begin("Alexander")
        let missed = try #require(missedSend)
        let appliedLeft = applied.leaveUnconfirmed(missed.token)
        #expect(appliedLeft)
        applied.adopt("Alex")
        let later = applied.begin("Alexander")
        #expect(applied.unconfirmed == nil && later != nil, "the read showed it was not applied, so a later explicit blur may send it")
    }

    @Test func aStaleTokenAndAnAdoptionDuringAWriteChangeNothing() throws {
        var save = TextAutosave(saved: "Alex")
        let firstSend = save.begin("Alexander")
        let first = try #require(firstSend)
        let staleAck = save.acknowledge(first.token + 1, canonical: "x")
        let staleReject = save.reject(first.token + 1)
        let staleLeave = save.leaveUnconfirmed(first.token + 1)
        #expect(!staleAck && !staleReject && !staleLeave)
        save.adopt("Server")
        #expect(save.saved == "Alex" && save.isWriting, "a fresh read never overwrites a write in flight")
        let ack = save.acknowledge(first.token, canonical: "Alexander")
        #expect(ack)
        let again = save.acknowledge(first.token, canonical: "again")
        #expect(!again)
        #expect(save.saved == "Alexander")
    }
}
