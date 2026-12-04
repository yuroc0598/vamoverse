import Foundation
import Testing
@testable import VamoKit

struct ToPayLineTests {
    @Test func theLessonDateStaysWhenADeadlineIsPresent() {
        let line = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "Sat, Dec 5, 10:30 AM", dueText: "by Sat, Dec 5", howText: "Venmo")
        #expect(line == "Sat, Dec 5, 10:30 AM · by Sat, Dec 5 · Venmo")
    }

    @Test func aLessonWithoutADeadlineShowsOnlyItsDate() {
        let line = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "Mon, Dec 7, 6:30 PM", dueText: nil, howText: nil)
        #expect(line == "Mon, Dec 7, 6:30 PM")
    }

    @Test func aDeadlineThatRepeatsTheDateIsNotSaidTwice() {
        let line = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "Mon, Dec 7, 6:30 PM", dueText: "Mon, Dec 7, 6:30 PM", howText: nil)
        #expect(line == "Mon, Dec 7, 6:30 PM")
    }

    @Test func twoBillsWithTheSameTitleAndAmountAreToldApartByTheirOwnDates() {
        let first = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "Sat, Nov 28, 4:00 PM", dueText: "Was due Sat, Nov 28", howText: "Venmo")
        let second = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "Sat, Dec 5, 4:00 PM", dueText: "by Sat, Dec 5", howText: "Zelle")
        #expect(first != second)
        #expect(first.contains("Nov 28, 4:00 PM") && second.contains("Dec 5, 4:00 PM"))
    }

    @Test func aMissingDateIsNeverFabricated() {
        let line = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "", dueText: "by Sat, Dec 5", howText: nil)
        #expect(line == "by Sat, Dec 5")
        let blank = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "  ", dueText: nil, howText: nil)
        #expect(blank == "")
    }

    @Test func feeFailureAndNoteKeepTheirPlaceBeforeTheDate() {
        let line = ToPayLine.text(fee: "No-show fee", failed: "Card didn’t go through", note: "Lesson", whenText: "Sat, Dec 5, 10:30 AM", dueText: "Was due Tue, Dec 1", howText: "Card")
        #expect(line == "No-show fee · Card didn’t go through · Lesson · Sat, Dec 5, 10:30 AM · Was due Tue, Dec 1 · Card")
    }

    @Test func aHeldCheckoutKeepsItsLessonDateBesideTheHoldTime() {
        let line = ToPayLine.text(fee: nil, failed: nil, note: nil, whenText: "Mon, Dec 7", dueText: "Held until 4:28 AM", howText: nil)
        #expect(line == "Mon, Dec 7 · Held until 4:28 AM")
    }

    @Test func emptyPiecesAreDropped() {
        let line = ToPayLine.text(fee: "", failed: nil, note: "", whenText: "Sat, Dec 5", dueText: "", howText: "")
        #expect(line == "Sat, Dec 5")
    }
}
