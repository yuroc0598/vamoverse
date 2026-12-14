import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const screens = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8')

describe('family registrations rows show avatars (photo or initials)', () => {
  it('myRegistrations row leads with a 28pt avatar', () => {
    expect(screens).toContain('Avatar(name: r.playerName, photoUrl: r.photoUrl, size: 28).accessibilityHidden(true)')
  })
})
