import Foundation
import Testing
@testable import VamoKit

struct SeriesAcceptCopyTests {
    @Test func seriesWordsMatchTheDoc() {
        #expect(SeriesAcceptCopy.title(kind: "private", sessionTitle: "X", coach: "Alex") == "Private lessons with Alex")
        #expect(SeriesAcceptCopy.title(kind: "group", sessionTitle: "Friday Group", coach: "Alex") == "Friday Group")
        #expect(SeriesAcceptCopy.datesLine(kidName: "Leo", seriesText: "Thursdays, Dec 3 to Dec 24 · 4 lessons · $35 each") == "Leo · Thursdays, Dec 3 to Dec 24 · 4 lessons · $35 each")
        #expect(SeriesAcceptCopy.datesLine(kidName: nil, seriesText: "Thursdays, Dec 3 to Dec 24 · 4 lessons · $35 each") == "Thursdays, Dec 3 to Dec 24 · 4 lessons · $35 each")
        #expect(SeriesAcceptCopy.amountLine(unitCents: 3500) == "$35 a lesson")
        #expect(SeriesAcceptCopy.allLessonsLine(count: 4) == "All 4 lessons")
        #expect(SeriesAcceptCopy.payBeforeEachLine(unitCents: 3500) == "You pay $35 before each lesson.")
        #expect(SeriesAcceptCopy.cardChargedDayBeforeLine == "Your card is charged the day before each lesson.")
        #expect(SeriesAcceptCopy.nextAddCard == "Next: add your card")
        #expect(SeriesAcceptCopy.otherWays == "Other ways")
        let iso = ISO8601DateFormatter()
        #expect(SeriesAcceptCopy.answerByLine(date: iso.date(from: "2026-12-02T16:00:00-08:00")!, timeZone: "America/Los_Angeles") == "Answer by Wed, Dec 2 at 4 PM")
    }

    @Test func cancelTermsLines() {
        #expect(SeriesAcceptCopy.cancelTermsLine(windowHours: 24, lateCents: 4500, unitCents: 9000, firstWithinWindow: false) == "Each lesson is free to cancel until 24 hours before. If you cancel a lesson later, the late fee is $45, half the price.")
        #expect(SeriesAcceptCopy.cancelTermsLine(windowHours: 24, lateCents: 4500, unitCents: 9000, firstWithinWindow: true) == "The first lesson is less than 24 hours away, so it can’t be cancelled for free. The others are free to cancel until 24 hours before. If you cancel a lesson later, the late fee is $45, half the price.")
        #expect(SeriesAcceptCopy.cancelTermsLine(windowHours: 24, lateCents: 0, unitCents: 9000, firstWithinWindow: false) == "Every lesson is free to cancel until it starts.")
    }
}
