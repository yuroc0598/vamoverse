import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const screen = readFileSync('ios-native/Vamoverse/SessionsScreen.swift', 'utf8')
describe('player Sessions lists tournament registrations (#84/#57/#100)', () => {
  it('fetches the viewer registrations alongside bookings', () => {
    expect(screen).toContain('session.api.allPages(.listRegistrations, MineInput(scope: scope))')
    expect(screen).toContain('regsOrEmpty("upcoming")')
    expect(screen).toContain('regsOrEmpty("past")')
  })
  it('renders registration rows linking to the registration', () => {
    expect(screen).toContain('AppLink.registration(id: reg.registration.id, token: nil)')
    expect(screen).toContain('.accessibilityIdentifier("sessions.reg.row")')
  })
  it('derives past kid filters from registrations too', () => {
    expect(screen).toContain('pastKids(playPast, regs: regPast)')
    expect(screen).toContain('filteredRegPast(data.regPast)')
    expect(screen).toContain('guard pastTypeMatches(reg.event.kind) else { return false }')
  })
})
