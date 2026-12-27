import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/SessionsScreen.swift', 'utf8')
describe('player Sessions lists tournament registrations (#84/#57/#100)', () => {
  it('fetches the viewer registrations alongside bookings', () => {
    expect(screen).toContain('session.api.allPages(.listRegistrations, MineInput(scope: scope, from: from, to: to))')
    expect(screen).toContain('regsOrEmpty("upcoming")')
    expect(screen).toContain('regsOrEmpty("past", from: range?.0, to: range?.1)')
  })
  it('renders registration rows linking to the registration', () => {
    expect(screen).toContain('AppLink.registration(id: reg.registration.id, token: nil)')
    expect(screen).toContain('.accessibilityIdentifier("sessions.reg.row")')
  })
  it('derives past kid filters from registrations too', () => {
    expect(screen).toContain('pastKids(playPast, regs: regPast)')
    expect(screen).toContain('regs: filteredRegPast(regs)')
    expect(screen).toContain('guard pastTypeMatches(reg.event.kind) && pastYearMatches(regStart(reg)) else { return false }')
  })
  it('keeps an open camp invitation under Current by scope, not by status', () => {
    expect(screen).toContain('playSection(data.playUpcoming, title: "CURRENT"')
    expect(screen).toContain('regs: data.regUpcoming')
    expect(screen).toContain('regsOrEmpty("upcoming")')
    expect(screen).toContain('regs: data.regPast')
    expect(screen).toContain('regsOrEmpty("past"')
    expect(screen).toContain('past: true')
  })
})
