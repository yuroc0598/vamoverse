import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
const about = readFileSync('ios-native/Vamoverse/AboutMeScreen.swift', 'utf8')
const mobile = readFileSync('ios-native/Vamoverse/ChangeMobileScreens.swift', 'utf8')

describe('profile editor Back (290, returns to Profile)', () => {
  it('field editors close their own push state instead of popping the path', () => {
    expect(settings).toContain('EPPageHeader(title: field.title, back: { open = nil })')
    expect(settings).not.toContain('EPPageHeader(title: field.title, back: { navigator.pop() })')
  })

  it('rating closes its own push state, route pushes keep pop', () => {
    expect(settings).toContain('RatingScreen(player: me, reload: reload, close: { ratingShown = false })')
    expect(settings).toContain('back: { if let close { close() } else { navigator.pop() } }')
    expect(settings).toContain('RatingScreen(player: me, reload: reload)\n')
  })

  it('about closes its own push state, default dismiss preserved', () => {
    expect(settings).toContain('AboutMeScreen(initial: details.aboutMe, reload: reload, close: { aboutShown = false })')
    expect(about).toContain('back: { if let close { close() } else { dismiss() } }')
  })

  it('mobile entry leaves to Profile, verify step still dismisses one level', () => {
    expect(mobile).toContain('EPPageHeader(title: ChangeMobileCopy.title, back: { leaveToProfile() })')
    expect(mobile).toContain('EPPageHeader(title: ChangeMobileCopy.verifyTitle, back: { dismiss() })')
  })

  it('Profile header itself still pops to Settings', () => {
    expect(settings).toContain('EPPageHeader(title: "Profile", back: { navigator.pop() })')
  })
})
