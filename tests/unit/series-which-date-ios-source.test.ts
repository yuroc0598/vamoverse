import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/SessionScreen.swift', 'utf8')
const series = readFileSync('ios-native/Vamoverse/SeriesScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/SeriesBooking.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const auth = readFileSync('ios-native/VamoKit/Sources/VamoKit/Auth.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const section = screen.slice(screen.indexOf('private struct SeriesBookSection'))

describe('298 which date on the iPhone (Once, Weekly)', () => {
  it('shows the series section only for a class with more than one date', () => {
    expect(screen).toContain('!page.isOwner && Labels.shared.presentedOfferingKind(page.session.kind) == "group" && series.sessions.count > 1')
    expect(screen).toContain('try? await session.api.run(.getSeries, SeriesViewInput(offeringId: page.session.offeringId))')
    expect(screen).toContain('var initialDate: String? = nil')
  })

  it('picks the first date of ?date=, else the page itself', () => {
    expect(section).toContain('VamoFormat.dayString($0.startsAt, timeZone: $0.timezone) == initialDate }) ?? lead')
    expect(section).toContain('sessions.first(where: { $0.id == page.session.id }) ?? lead')
  })

  it('renders chips, the Just line and the picked-date facts', () => {
    expect(section).toContain('SeriesBooking.chipTitle(date, dayCount: dayCount)')
    expect(section).toContain('.accessibilityIdentifier("series.date.\\(date.id)")')
    expect(section).toContain('SeriesBooking.justLine(picked)')
    expect(section).toContain('SeriesBooking.levelLine(picked)')
    expect(section).toContain('SeriesBooking.headerLines(series: series.series, sessions: sessions)')
  })

  it('books Weekly from the picked day through the last date', () => {
    expect(section).toContain('SeriesBooking.datesLine(targets)')
    expect(section).toContain('sessions.filter { VamoFormat.dayString($0.startsAt, timeZone: $0.timezone) >= day }')
    expect(section).toContain('OrderQuoteInput(sessionId: picked.id')
    expect(section).toContain('repeat: RepeatInput(untilDate: until)')
    expect(section).toContain('CreateBookingInput(sessionId: picked.id')
    expect(section).toContain('Text("To pay · \\(wWho) · \\(quote.totalText)")')
    expect(section).toContain('SeriesBooking.timesLine(unitCents:')
  })

  it('asks the server question before a mixed Weekly booking', () => {
    expect(section).toContain('if wQuote?.ask != nil { wAskSent = false; wAsking = true } else { bookWeekly(ask: nil) }')
    expect(section).toContain('SentQuestionBox(title: ask.text')
    expect(section).toContain('waitlistPlayerIds: ask?.waitlistPlayerIds ?? []')
    expect(section).toContain('requestPlayerIds: ask?.requestPlayerIds ?? []')
  })

  it('carries repeat, waitlist and request on the booking inputs', () => {
    expect(commands).toContain('public struct RepeatInput: Encodable, Sendable, Equatable')
    expect(commands).toContain('public let `repeat`: RepeatInput?')
    expect(commands).toContain('public let waitlistPlayerIds: [String]?')
    expect(commands).toContain('public let requestPlayerIds: [String]?')
    expect(auth).toContain('public let `repeat`: RepeatInput?')
    expect(auth).toContain('public let players: [Kid]?')
    expect(auth).toContain('public let ask: Ask?')
    expect(auth).toContain('public let notes: [String]?')
    expect(auth).toContain('public let repeatText: String?')
    expect(models).toContain('public let waitlisted: [Booking]?')
    expect(models).toContain('public let requested: [Booking]?')
  })
})

describe('176 your words on each date', () => {
  it('reads your bookings and writes the mock state per date', () => {
    expect(series).toContain('session.api.allPages(.listBookings, BookingsMineInput(scope: "upcoming"))')
    expect(series).toContain('SeriesWords.state(for: mine, myPlayerId: me)')
    expect(series).toContain('SeriesWords.legacy(mine: item.mine, child: item.mineChild?.child?.firstName)')
    expect(series).not.toContain('mine.capitalized')
    expect(kit).toContain('You’re booked')
    expect(kit).toContain('On the waitlist')
    expect(kit).toContain('A spot opened for')
  })
})
