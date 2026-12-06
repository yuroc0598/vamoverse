import Testing
@testable import VamoKit

struct TextAutosaveTests {
    @Test func aChangedValueIsSentOnceAndNothingElseGoesOutWhileItIsInFlight() throws {
        var save = TextAutosave(saved: "Alex")
        #expect(save.begin("Alex") == nil)
        let first = try #require(save.begin("Alexander"))
        #expect(first.value == "Alexander" && save.isWriting && save.submitted == "Alexander")
        #expect(save.begin("Alexandra") == nil, "one write in flight per field")
        #expect(save.begin("Alexander") == nil)
    }

    @Test func successRecordsTheSubmittedValueNotTheNewerDraftAndTheNewerDraftIsSentNext() throws {
        var save = TextAutosave(saved: "Alex")
        let first = try #require(save.begin("Alexander"))
        #expect(save.begin("Alexa") == nil)
        #expect(save.acknowledge(first.token, canonical: first.value))
        #expect(save.saved == "Alexander" && !save.isWriting && save.submitted == nil)
        let next = try #require(save.begin("Alexa"), "a draft typed during the write is still pending and goes out next")
        #expect(next.value == "Alexa" && next.token != first.token)
        #expect(save.begin("Alexander") == nil, "the saved value is never sent again")
    }

    @Test func aDefiniteFailureKeepsTheOldSavedValueAndAllowsADeliberateRetryOfTheSameText() throws {
        var save = TextAutosave(saved: "Alex")
        let first = try #require(save.begin("Alexander"))
        #expect(save.reject(first.token))
        #expect(save.saved == "Alex" && !save.isWriting)
        #expect(save.begin("Alexander") != nil)
    }

    @Test func anAmbiguousOutcomeIsNeverReplayedButADifferentValueOrAFreshReadMoves() throws {
        var save = TextAutosave(saved: "Alex")
        let first = try #require(save.begin("Alexander"))
        #expect(save.leaveUnconfirmed(first.token))
        #expect(save.unconfirmed == "Alexander" && save.saved == "Alex" && !save.isWriting)
        #expect(save.begin("Alexander") == nil, "the ambiguous value is not sent again on its own")
        #expect(save.begin("Alexa") != nil, "a different draft is a new, deliberate write")
        var other = TextAutosave(saved: "Alex")
        let ticket = try #require(other.begin("Alexander"))
        other.leaveUnconfirmed(ticket.token)
        other.adopt("Alexander")
        #expect(other.saved == "Alexander" && other.unconfirmed == nil)
        var applied = TextAutosave(saved: "Alex")
        let missed = try #require(applied.begin("Alexander"))
        applied.leaveUnconfirmed(missed.token)
        applied.adopt("Alex")
        #expect(applied.unconfirmed == nil && applied.begin("Alexander") != nil, "the read showed it was not applied, so a later explicit blur may send it")
    }

    @Test func aStaleTokenAndAnAdoptionDuringAWriteChangeNothing() throws {
        var save = TextAutosave(saved: "Alex")
        let first = try #require(save.begin("Alexander"))
        #expect(!save.acknowledge(first.token + 1, canonical: "x") && !save.reject(first.token + 1) && !save.leaveUnconfirmed(first.token + 1))
        save.adopt("Server")
        #expect(save.saved == "Alex" && save.isWriting, "a fresh read never overwrites a write in flight")
        #expect(save.acknowledge(first.token, canonical: "Alexander"))
        #expect(!save.acknowledge(first.token, canonical: "again"))
        #expect(save.saved == "Alexander")
    }
}
