import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const sheet = readFileSync('ios-native/Vamoverse/BookingScreen.swift', 'utf8')

describe('208 kid lesson sheet has no notification prompt card (build #10)', () => {
  it('shows no Turn-on-notifications card on the sheet', () => {
    expect(sheet).not.toContain('PushPrompt')
    expect(sheet).not.toContain('push.enable')
  })

  it('keeps permission reachable through Settings Notifications, not the sheet', () => {
    const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
    expect(settings).toContain('requestPermission()')
  })
})
