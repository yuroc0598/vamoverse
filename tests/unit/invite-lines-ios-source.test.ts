import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const booking = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')
const todo = readFileSync('ios-native/Vamoverse/InviteCardViews.swift', 'utf8')
const events = readFileSync('ios-native/Vamoverse/EventScreens.swift', 'utf8')
const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')

describe('invite lines on booking, todo, camp row, share title', () => {
  it('shows the invite head, free line and answer line on an invited booking', () => {
    expect(booking).toContain('BookingInviteLines.inviteLine(coach:')
    expect(booking).toContain('BookingInviteLines.freeLine(quote:')
    expect(booking).toContain('BookingInviteLines.answerLine(date:')
    expect(booking).toContain('.accessibilityIdentifier("booking.inviteHead")')
    expect(booking).toContain('.accessibilityIdentifier("booking.inviteFree")')
    expect(booking).toContain('.accessibilityIdentifier("booking.inviteAnswer")')
    expect(booking).toContain('.getJoinQuote, JoinQuoteInput(sessionId: detail.session.id, playerId: playerId)')
  })

  it('answers below the invited line in the to-do row', () => {
    const who = todo.indexOf('whoLine')
    const due = todo.indexOf('dueLine(answerBy)')
    expect(who).toBeGreaterThan(-1)
    expect(due).toBeGreaterThan(who)
    expect(todo).toContain('Text("Answer by \\(InviteCardFormat.dayTime(answerBy')
  })

  it('lists the days that are on in the camp registration row', () => {
    expect(events).toContain('CampWholeCancel.regDaysLabel(optionLabel: r.optionLabel')
  })

  it('titles the visitor share page Share', () => {
    expect(provider).toContain('ShareQRScreen(url: qrURL, title: "Share")')
    expect(provider).not.toContain('Share my page')
  })
})
