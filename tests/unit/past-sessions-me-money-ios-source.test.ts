import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/SessionsScreen.swift', 'utf8')
const look = readFileSync('ios-native/Vamoverse/MeLook.swift', 'utf8')
const past = readFileSync('ios-native/Vamoverse/PastSessionViews.swift', 'utf8')
const ledger = readFileSync('ios-native/Vamoverse/MoneyLedgerRowView.swift', 'utf8')
const family = readFileSync('ios-native/Vamoverse/FamilyScreen.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/SessionsRows.swift', 'utf8')

describe('past sessions, me icons and money badges (build 83 slice D)', () => {
  it('points the Me sessions row at a calendar check and family at a heart', () => {
    expect(look).toContain('case "sessions": "calendar.badge.checkmark"')
    expect(look).toContain('static let family = "heart.circle"')
    expect(look).toContain('case "me.parentalControls": "figure.and.child.holdinghands"')
    expect(look).not.toContain('person.badge.plus')
  })

  it('covers all five event types with mock labels, short menu labels, glyphs and type colors', () => {
    for (const label of ['Private lessons', 'Group lessons', 'Paid hitting', 'Camps', 'Tournaments']) {
      expect(past).toContain(label)
    }
    for (const short of ['"Private"', '"Group"', '"Hitting"', '"Camps"', '"Tournaments"']) {
      expect(past).toContain(short)
    }
    for (const hex of ['0x1F5FA8', '0x6B3FA0', '0x8A5A00', '0x0B6E73', '0x93348F', '0xE7F0FB', '0xF0EAFA', '0xFBF1DA', '0xDFF3F2', '0xF7E8F6']) {
      expect(past).toContain(hex)
    }
    expect(past).toContain('"tent"')
    expect(past).toContain('"trophy"')
    expect(past).toContain('"semi_private"')
    expect(past).toContain('"event", "match"')
  })

  it('embeds the genuine Lucide piggy-bank and MDI child vectors verbatim with attribution, never substitutes', () => {
    expect(past).toContain('Lucide piggy-bank, ISC License, Lucide contributors. Path data embedded verbatim.')
    expect(past).toContain('M19 5c-1.5 0-2.8 1.4-3 2-3.5-1.5-11-.3-11 5 0 1.8 0 3 2 4.5V20h4v-2h3v2h4v-4c1-.5 1.7-1 2-2h2v-4h-2c0-1-.5-1.5-1-2V5z')
    expect(past).toContain('M2 9v1c0 1.1.9 2 2 2h1')
    expect(past).toContain('M16 11h.01')
    expect(past).toContain('Material Design Icons human-male-child, Apache-2.0, Google. Path data embedded verbatim.')
    expect(past).toContain('M7 2C5.9 2 5 2.9 5 4S5.9 6 7 6 9 5.11 9 4 8.11 2 7 2M5 7')
    expect(past).toContain('M5 12h14')
    expect(past).toContain('M12 5v14')
    expect(past).toContain('SvgPathRenderer')
    expect(past).toContain('case "s":')
    expect(past).not.toContain('PiggyBankShape')
  })

  it('announces flow marks and draws the due outline as a dashed circle', () => {
    expect(past).toContain('"Pending payment · \\(kind)"')
    expect(past).toContain('dash: [5, 4]')
    expect(past).toContain('.frame(width: ring ? 32 : nil, height: ring ? 32 : 22)')
    expect(past).toContain('Circle()')
  })

  it('decodes the server unsettled signal tolerantly with event rows and status', () => {
    expect(rows).toContain('public let eventId: String?')
    expect(rows).toContain('public let unsettled: Bool')
    expect(rows).toContain('public let status: String')
    expect(rows).toContain('public let offeringId: String?')
    expect(rows).toContain('decodeIfPresent(Bool.self, forKey: .unsettled) ?? false')
    expect(rows).toContain('decodeIfPresent(String.self, forKey: .status) ?? "scheduled"')
    expect(rows).toContain('public var isEvent: Bool { eventId != nil }')
    expect(rows).toContain('totalCents > 0')
    expect(rows).toContain('priceFree')
  })

  it('keeps past rows amount-free with type dots, server-signal flow marks, newest-first merge and cancelled exclusion', () => {
    expect(screen).toContain('pastOfferRow')
    expect(screen).toContain('pastPlayRow')
    expect(screen).toContain('pastKindIcon(kind: row.kind)')
    expect(screen).toContain('PastFlowMark(income: row.isOneToOne ? (row.bookingAmountCents ?? 0) > 0 : row.hasIncome, expense: false, pending: row.unsettled)')
    expect(screen).toContain('PastFlowMark(income: false, expense: item.session.priceCents > 0, pending: pastDue(item))')
    expect(screen).toContain('pastDue')
    expect(screen).toContain('!["paid", "paid_external", "credit"].contains(item.booking.paymentStatus)')
    expect(screen).toContain('item.booking.status != "late_cancelled"')
    expect(screen).toContain('$0.status != "cancelled"')
    expect(screen).toContain('.sorted { $0.startsAt > $1.startsAt }')
    expect(screen).toContain('.sorted { $0.session.startsAt > $1.session.startsAt }')
    expect(screen).toContain('pastMerged')
    expect(screen).toContain('No past sessions match these filters.')
    expect(screen).not.toContain('offerRow($0, past: true)')
  })

  it('routes past event rows to the event page and labels camp and tournament offer rows', () => {
    expect(screen).toContain('AppLink.event(id: eventId)')
    expect(screen).toContain('pastOfferDestination')
    expect(screen).toContain('offerKindLabel')
    expect(screen).toContain('kind == "camp" || kind == "tournament"')
  })

  it('filters the past list by kid and by all-types menu without touching upcoming rows', () => {
    expect(screen).toContain('sessions.past.kid.')
    expect(screen).toContain('sessions.past.type')
    expect(screen).toContain('pastTypeMenu')
    expect(screen).toContain('pastFilterBar')
    expect(screen).toContain('pastKid = pastKid == kid.id ? nil : kid.id')
    expect(screen).toContain('(item.booking.playerId ?? item.booking.playerName) == kid')
    expect(screen).toContain('"All types"')
    expect(screen).toContain('offerRow(row, past: past, soonest:')
    expect(screen).toContain('Text("$")')
  })

  it('badges ledger amounts from the server side with piggy and money-with-wings', () => {
    expect(ledger).toContain('PastFlowMark(income: row.amountCents >= 0, expense: row.amountCents < 0, pending: isPending, ring: false)')
    expect(ledger).toContain('Text(row.amountText)')
    expect(ledger).toContain('.accessibilityLabel(Text(verbatim: isPending ? pendingSpeech : row.amountText))')
    expect(ledger).toContain('MoneyIdentity(row: row, size: 32)')
    expect(past).toContain('PiggyBankIcon(size: 20)')
    expect(past).toContain('💸')
  })

  it('shows add-your-child as a hand-holding adult and child with a plus', () => {
    expect(family).toContain('AddChildIcon()')
    expect(family).toContain('.accessibilityIdentifier("family.add")')
    expect(family).not.toContain('person.badge.plus')
    expect(family).not.toContain('HubLabel(title: "Add your child"')
    expect(past).toContain('struct AddChildIcon: View')
    expect(past).toContain('SvgPathShape(data: [VectorArt.mdiChild])')
  })
})
