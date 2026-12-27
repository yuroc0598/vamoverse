import Foundation
import Testing
@testable import VamoKit

struct SheetItemTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarPalette.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: SheetItemTests.appSources != nil)) func itemSheetsNeverOpenEmpty() {
        let wait = Self.source("WaitPlaceSection.swift")
        #expect(wait.contains(".sheet(item: $takeView, onDismiss:"))
        #expect(!wait.contains("showTake"))
        let cal = Self.source("CalendarAgendaViews.swift")
        #expect(cal.components(separatedBy: ".sheet(item: $filledInfo)").count - 1 == 2)
        #expect(!cal.contains("filledShown"))
        #expect(Self.source("InboxScreens.swift").contains(".sheet(item: $filledInfo)"))
        #expect(Self.source("InviteCardViews.swift").components(separatedBy: ".sheet(item: $filledInfo)").count - 1 == 2)
        let day = Self.source("EventDetailsScreen.swift")
        #expect(day.contains(".sheet(item: $dayQuestion)"))
        #expect(!day.contains("confirmingDay"))
        let camp = Self.source("EventScreens.swift")
        #expect(camp.contains(".sheet(item: $dayQuestion)"))
        #expect(camp.contains(".sheet(item: $eventQuestion)"))
        #expect(!camp.contains("confirmCancel"))
        #expect(Self.source("AllStudentsScreens.swift").contains(".navigationDestination(item: $sentItem)"))
        #expect(Self.source("GroupDetailsScreen.swift").contains(".navigationDestination(item: $openedPin)"))
    }

    @Test(.enabled(if: SheetItemTests.appSources != nil)) func bookCheckoutSurvivesThePop() {
        let book = Self.source("AvailabilityBookScreen.swift")
        #expect(book.contains(".bookingCheckout($checkout)"))
        #expect(!book.contains(".checkoutSession("))
        #expect(book.contains("pendingCheckout"))
        #expect(book.contains("refetchBookingUntilSettled"))
    }

    @Test(.enabled(if: SheetItemTests.appSources != nil)) func requestBoxListsOnlyMovedDates() {
        let box = Self.source("MoveAnswersScreen.swift")
        #expect(box.contains("let dates = card.movedDates"))
        #expect(box.contains("MoveCopy.oneAnswerCovers(count: dates.count)"))
        #expect(box.contains("card.movedDates.first ?? card.dates.first"))
    }

    @Test(.enabled(if: SheetItemTests.appSources != nil)) func markPaidSendsTheShownSum() {
        let manage = Self.source("ManageSessionScreen.swift")
        #expect(manage.contains("seenCents: entry.seenCents, gotItCents: entry.gotItCents"))
        let details = Self.source("EventDetailsScreen.swift")
        #expect(details.contains("seenCents: entry.seenCents, gotItCents: entry.gotItCents"))
        #expect(details.contains("error.reason == \"amount_changed\" || error.reason == \"report_open\""))
        let student = Self.source("StudentScreen.swift")
        #expect(student.contains("seenCents: row.amountCents"))
        #expect(student.contains("row.reportedText == nil ? row.amountCents : nil"))
        #expect(student.contains("methods.isEmpty { return nil }"))
        let lesson = Self.source("LessonDetailScreen.swift")
        #expect(lesson.contains("error.reason == \"amount_changed\" || error.reason == \"report_open\""))
    }
}
