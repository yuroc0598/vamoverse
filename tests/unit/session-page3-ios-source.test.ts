import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/SeriesBooking.swift', 'utf8')

describe('session page part 3 on the iPhone (rows, class variant, roster)', () => {
  it('lists When, With, Place, Price and class Spots as rows', () => {
    expect(screen).toContain('findRow(label: "When", id: "when")')
    expect(screen).toContain('NavigationLink(value: AppLink.provider(slug: s.providerSlug))')
    expect(screen).toContain('findRow(label: "Place", id: "place")')
    expect(screen).toContain('SeriesBooking.levelName(system: s.levelSystem, min: s.levelMin, max: s.levelMax)')
    expect(screen).toContain('Text("Spots on \\(VamoFormat.date(s.startsAt, timeZone: s.timezone))")')
    expect(screen).toContain('SeriesBooking.spotsLine(capacity: s.capacity, taken: s.seatsTaken)')
    expect(kit).toContain('public static func spotsLine(capacity: Int, taken: Int) -> String')
    expect(kit).toContain('public static func levelName(system: String?, min: Double?, max: Double?) -> String?')
  })

  it('shows Event details with your bookings and past sessions for a class with bookings', () => {
    expect(screen).toContain('EPPageHeader(title: eventTitle ? "Event details" : "Session details"')
    expect(screen).toContain('SageHeader("Your bookings")')
    expect(screen).toContain('SageHeader("Past Sessions")')
    expect(screen).toContain('NavigationLink(value: AppLink.booking(id: m.booking.id, token: nil))')
    expect(screen).toContain('session.api.allPages(.listBookings, BookingsMineInput(scope: "upcoming"))')
    expect(screen).toContain('session.api.allPages(.listBookings, BookingsMineInput(scope: "past"))')
    expect(screen).toContain('$0.session.endsAt >= Business.now()')
    expect(screen).toContain('$0.session.endsAt < Business.now()')
    expect(screen).not.toContain('endsAt >= Date()')
  })

  it('sends signed-out visitors to sign in and shows the coach the waitlist', () => {
    expect(screen).toContain('visitorSignUp?.start(Resume(link: .session(id: page.session.id)))')
    expect(screen).toContain('.accessibilityIdentifier("session.signin")')
    expect(screen).toContain('session.api.run(.getRoster, SessionIdInput(sessionId: page.session.id))')
    expect(screen).toContain('ClassWaitlistSection(entries: roster, sessionTitle: page.session.title')
  })
})
