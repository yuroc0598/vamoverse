import Foundation
import Testing
@testable import VamoKit

struct CalendarEventRouteTests {
    @Test func coachCampDayOpensEventDetails() {
        let link = CalendarItem.Link(sessionId: nil, eventId: "evd_camp", dayId: "evd_day1", bookingId: nil, registrationId: nil)
        #expect(link.appLink() == .manageSession(id: "evd_day1"))
        #expect(link.agendaDayRoute() == .manageSession(id: "evd_day1"))
    }

    @Test func coachTournamentDayOpensEventDetails() {
        let link = CalendarItem.Link(sessionId: nil, eventId: "evd_open", dayId: "evd_open_day", bookingId: nil, registrationId: nil)
        #expect(link.appLink() == .manageSession(id: "evd_open_day"))
        #expect(link.agendaDayRoute() == .manageSession(id: "evd_open_day"))
    }

    @Test func familyCampDayOpensItsRegistration() {
        let link = CalendarItem.Link(sessionId: nil, eventId: "evd_camp", dayId: "evd_day1", bookingId: nil, registrationId: "reg_9")
        #expect(link.appLink() == .registration(id: "reg_9", token: nil))
    }

    @Test func sessionAndBookingRoutesUntouched() {
        #expect(CalendarItem.Link(sessionId: "ses_1", eventId: nil, dayId: nil, bookingId: nil, registrationId: nil).appLink() == .manageSession(id: "ses_1"))
        #expect(CalendarItem.Link(sessionId: nil, eventId: nil, dayId: nil, bookingId: "bkg_1", registrationId: nil).appLink() == .booking(id: "bkg_1", token: nil))
        #expect(CalendarItem.Link(sessionId: nil, eventId: nil, dayId: nil, bookingId: nil, registrationId: nil).appLink() == nil)
        #expect(CalendarItem.Link(sessionId: "ses_1", eventId: nil, dayId: nil, bookingId: nil, registrationId: nil).agendaDayRoute() == nil)
    }
}
