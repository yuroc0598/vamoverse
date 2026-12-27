import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
const screens = readFileSync('ios-native/Vamoverse/EventScreens.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/Events.swift', 'utf8')

describe('camp invite stays signable after the deadline (#65)', () => {
  it('reads the invite window off each choice, defaulting shut for old payloads', () => {
    expect(models).toContain('public let inviteOpen: Bool')
    expect(models).toContain('public let inviteUntil: Date?')
    expect(models).toContain("inviteOpen = try c.decodeIfPresent(Bool.self, forKey: .inviteOpen) ?? false")
    expect(models).toContain('inviteUntil = try c.decodeIfPresent(Date.self, forKey: .inviteUntil)')
  })
  it('treats an invited choice as bookable, never waitlist', () => {
    expect(signup).toContain('let open = e?.eligible == true || e?.waitlist == true || e?.inviteOpen == true')
    expect(signup).toContain('($0.eligible || $0.waitlist || $0.inviteOpen)')
    expect(signup).toContain('.map { $0.waitlist && !$0.inviteOpen } ?? false')
    expect(signup).toContain('.map { !$0.inviteOpen && $0.waitlist != true } ?? true')
  })
  it('labels the entry Register while an invite is open', () => {
    expect(screens).toContain('page.waitlistOpen && !page.open && !inviteOpen(page) ? "Join the waitlist"')
  })
})
