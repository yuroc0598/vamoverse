import Foundation
import Testing
@testable import VamoKit

struct LetInOutcomeTests {
    private func output(_ text: String) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) }

    private let confirmed = #"{"id":"bkg_1","status":"confirmed","outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM","message":"Kai is in. Kai Ito was told."}"#
    private let waitlisted = #"{"id":"bkg_2","status":"waitlisted","outcome":"waitlisted","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":null,"message":"Kai is first on the waitlist. Kai Ito was told."}"#
    private let offered = #"{"id":"bkg_3","status":"offered","outcome":"offered","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":null,"offerExpiresAt":"2026-12-05T17:00:00.000Z","message":"Lee is in. Lee Park was told."}"#

    @Test func aConfirmedOutcomeWithANonblankLineShowsThatLineVerbatim() throws {
        let result = LetInOutcome(output: try output(confirmed))
        #expect(result.outcome == .confirmed && result.whenText == "Sat Dec 12, 9:00 AM" && result.confirmation == "Kai is in · Sat Dec 12, 9:00 AM")
        let typed = try JSONDecoder().decode(LetInOutcome.self, from: Data(confirmed.utf8))
        #expect(typed == result)
        let literal = LetInOutcome(output: try output(#"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":"$&{when} is in · Sat Dec 12, 9:00 AM"}"#))
        #expect(literal.confirmation == "$&{when} is in · Sat Dec 12, 9:00 AM")
        let spaced = LetInOutcome(output: try output(#"{"outcome":"confirmed","confirmedLine":"  Kai is in · Sat Dec 12, 9:00 AM "}"#))
        #expect(spaced.confirmation == "  Kai is in · Sat Dec 12, 9:00 AM ")
    }

    @Test func waitlistedAndOfferedStayDistinctAndNeverConfirmEvenWhenTheLegacyMessageSaysIsIn() throws {
        let waiting = LetInOutcome(output: try output(waitlisted))
        let offer = LetInOutcome(output: try output(offered))
        #expect(waiting.outcome == .waitlisted && waiting.confirmation == nil && waiting.whenText == "Sat Dec 12, 9:00 AM")
        #expect(offer.outcome == .offered && offer.confirmation == nil)
        #expect(offered.contains("Lee is in."))
        let forged = LetInOutcome(output: try output(#"{"outcome":"offered","confirmedLine":"Lee is in · Sat Dec 12, 9:00 AM","message":"Lee is in. Lee Park was told."}"#))
        #expect(forged.outcome == .offered && forged.confirmation == nil)
        let forgedWaitlist = LetInOutcome(output: try output(#"{"outcome":"waitlisted","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#))
        #expect(forgedWaitlist.confirmation == nil)
        #expect(waiting.outcome != offer.outcome)
    }

    @Test func aMissingUnknownOrMiscasedOutcomeIsNeverASuccessAndTheLegacyMessageIsNeverUsed() throws {
        let cases = [
            #"{"id":"bkg_1","status":"confirmed","message":"Kai is in. Kai Ito was told."}"#,
            #"{"outcome":"pending","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM","message":"Kai is in."}"#,
            #"{"outcome":"Confirmed","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#,
            #"{"outcome":"CONFIRMED","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#,
            #"{"outcome":"","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#,
            #"{"outcome":null,"confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#,
            #"{"outcome":7,"confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#,
            #"{"outcome":["confirmed"],"confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#,
        ]
        for text in cases {
            let result = LetInOutcome(output: try output(text))
            #expect(result.outcome == nil && result.confirmation == nil, "\(text)")
        }
        for value in [JSONValue?.none, .some(.null), .some(.string("Kai is in")), .some(.array([])), .some(.number(1)), .some(.bool(true)), .some(.object([:]))] {
            let result = LetInOutcome(output: value)
            #expect(result.outcome == nil && result.confirmation == nil && result.whenText == nil)
        }
        let labels = Mirror(reflecting: LetInOutcome(output: nil)).children.compactMap(\.label)
        #expect(!labels.contains("message"))
    }

    @Test func aConfirmedOutcomeWithoutACompleteLineIsNotASuccessAndTheDateIsNeverSynthesized() throws {
        let cases = [
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM"}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":null}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":""}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":"   \t\n"}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":42}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":["Kai is in"]}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":{"text":"Kai is in"}}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","message":"Kai is in. Kai Ito was told."}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":null,"message":"Kai is in. Kai Ito was told."}"#,
            #"{"outcome":"confirmed","whenText":"Sat Dec 12, 9:00 AM","confirmedLine":"  ","message":"Kai is in. Kai Ito was told."}"#,
        ]
        for text in cases {
            let result = LetInOutcome(output: try output(text))
            #expect(result.outcome == .confirmed && result.confirmation == nil && result.whenText == "Sat Dec 12, 9:00 AM", "\(text)")
        }
        let noWhen = LetInOutcome(output: try output(#"{"outcome":"confirmed","confirmedLine":"Kai is in · Sat Dec 12, 9:00 AM"}"#))
        #expect(noWhen.whenText == nil && noWhen.confirmation == "Kai is in · Sat Dec 12, 9:00 AM")
        let typedMissing = try JSONDecoder().decode(LetInOutcome.self, from: Data("{}".utf8))
        #expect(typedMissing.outcome == nil && typedMissing.confirmation == nil)
        let typedNull = try JSONDecoder().decode(LetInOutcome.self, from: Data("null".utf8))
        #expect(typedNull.outcome == nil && typedNull.confirmation == nil)
    }

    @Test func theInRowLineIsRecordedOnlyForARealConfirmationAndSurvivesRefreshesUntilAnExplicitClear() throws {
        var feedback = LetInFeedback()
        let waitlist = feedback.record(rowKey: "todo.request.bkg_2", output: try output(waitlisted))
        let unknown = feedback.record(rowKey: "todo.request.bkg_4", output: try output(#"{"status":"confirmed","message":"Kai is in."}"#))
        let missing = feedback.record(rowKey: "todo.request.bkg_5", output: nil)
        #expect(waitlist.outcome == .waitlisted && unknown.outcome == nil && missing.outcome == nil)
        #expect(feedback.lines.isEmpty && feedback.confirmation(for: "todo.request.bkg_2") == nil)
        let first = feedback.record(rowKey: "todo.request.bkg_1", output: try output(confirmed))
        #expect(first.confirmation == "Kai is in · Sat Dec 12, 9:00 AM" && feedback.confirmation(for: "todo.request.bkg_1") == "Kai is in · Sat Dec 12, 9:00 AM")
        let other = feedback.record(rowKey: "todo.request.bkg_7", output: try output(#"{"outcome":"confirmed","confirmedLine":"Maya is in · Sun Dec 13, 10:00 AM"}"#))
        #expect(other.confirmation == "Maya is in · Sun Dec 13, 10:00 AM" && feedback.lines.count == 2)
        let again = feedback.record(rowKey: "todo.request.bkg_2", output: try output(offered))
        #expect(again.outcome == .offered && feedback.lines.count == 2 && feedback.confirmation(for: "todo.request.bkg_2") == nil)
        #expect(feedback.confirmation(for: "todo.request.bkg_1") == "Kai is in · Sat Dec 12, 9:00 AM")
        feedback.clear()
        #expect(feedback.lines.isEmpty && feedback.confirmation(for: "todo.request.bkg_1") == nil)
        let late = feedback.record(rowKey: "todo.request.bkg_1", output: try output(waitlisted))
        #expect(late.confirmation == nil && feedback.lines.isEmpty)
    }
}
