import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const edit = readFileSync('ios-native/Vamoverse/EditProfileScreen.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeProfile.swift', 'utf8')

describe('editor identity always shows the handle (UX-1 #102 follow-up)', () => {
  it('shows the username row for every account without a role gate', () => {
    expect(edit).toContain('EditProfileLeafRow(title: "Username", value: "@\\(details.username)"')
    expect(edit).not.toContain('showHandle')
    expect(edit).not.toContain('MyPageRole')
  })

  it('shows the same handle on Me', () => {
    expect(me).toContain('"@\\(liveUsername)"')
    expect(me).toContain('.accessibilityIdentifier("me.username")')
  })
})
