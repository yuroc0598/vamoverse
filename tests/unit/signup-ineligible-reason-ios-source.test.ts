import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const signup = readFileSync('ios-native/Vamoverse/EventSignup.swift', 'utf8')
describe('zero-eligible members show their reason (#49)', () => {
  it('renders not_eligible attendText beside the name, disabled', () => {
    expect(signup).toContain('let ineligible = m.attend == "not_eligible"')
    expect(signup).toContain('m.attendText ?? "Not eligible"')
    expect(signup).toContain('.disabled((taken || ineligible) && !on)')
  })
  it('replaces the dead pick prompt with a no-choices reason', () => {
    expect(signup).toContain('private var noEligibleChoices: Bool { !family.contains { $0.attend == nil || $0.attend == "pick" } }')
    expect(signup).toContain('if members.isEmpty, noEligibleChoices { return noChoiceReason }')
    expect(signup).toContain('is already signed up, and no one else is eligible.')
  })
  it('keeps the pick prompt and Family link when choices exist', () => {
    expect(signup).toContain('Labels.shared.payCopy("pickWho", fallback: "Pick who’s playing")')
    expect(signup).toContain('.accessibilityIdentifier("signup.addChild")')
  })
})
