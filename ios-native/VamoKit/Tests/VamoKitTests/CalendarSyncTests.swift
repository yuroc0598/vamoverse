import Foundation
import Testing
@testable import VamoKit

struct CalendarSyncTests {
    private func feed() throws -> CalendarFeed {
        let json = """
        {"httpsUrl":"https://vamoverse.example/api/calendar/abc123.ics","webcalUrl":"webcal://vamoverse.example/api/calendar/abc123.ics",
         "googleUrl":"https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fvamoverse.example%2Fapi%2Fcalendar%2Fabc123.ics","createdAt":"2026-12-01T10:00:00Z"}
        """
        return try VamoJSON.decoder().decode(CalendarFeed.self, from: Data(json.utf8))
    }

    @Test func appleAndGoogleKeepTheirExistingFeedDestinations() throws {
        let source = try feed()
        let links = CalendarSyncLinks(feed: source)
        #expect(links.apple == source.webcalUrl)
        #expect(links.google == source.googleUrl)
    }

    @Test func outlookUsesTheSamePrivateHttpsFeedAndNoSecondUrl() throws {
        let source = try feed()
        let links = CalendarSyncLinks(feed: source)
        let scheme = links.outlookCopy.scheme
        let text = links.outlookCopy.absoluteString.lowercased()
        #expect(links.outlookCopy == source.httpsUrl)
        #expect(scheme == "https")
        #expect(!text.contains("outlook"))
    }

    @Test func theOutlookInstructionIsTheApprovedTextExactly() {
        let text = CalendarSyncCopy.outlookInstruction
        #expect(text == "Copy the link. In Outlook on the web, go to Calendar → Add calendar → Subscribe from web, then paste it.")
    }

    @Test func theInstructionMakesNoConnectionVerificationOrTwoWayClaim() {
        let text = CalendarSyncCopy.outlookInstruction.lowercased()
        for word in ["connected", "connect ", "sync now", "two-way", "verified", "disconnect", "sign in", "account"] {
            #expect(!text.contains(word))
        }
    }

    @Test func theHeadingsNameTheThreeSubscriptionRows() {
        let headings = [CalendarSyncCopy.appleHeading, CalendarSyncCopy.googleHeading, CalendarSyncCopy.outlookHeading]
        #expect(headings == ["Apple Calendar", "Google Calendar", "Outlook"])
    }

    @Test func theExistingCatalogCopyForCopyPrivacyAndResetIsUntouched() {
        let copied = Labels.shared.calendar("copied")
        let privacy = Labels.shared.calendar("private")
        let confirm = Labels.shared.calendar("resetConfirm")
        #expect(copied == "Link copied")
        #expect(privacy == "Anyone with this link can see your schedule. Reset it if you shared it by mistake.")
        #expect(confirm == "Make a new link? The old one stops working in every calendar that uses it.")
    }
}
