import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const cal = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('Icon consistency (I1 lesson glyph, I4 mute fill)', () => {
  it('renders every lesson kind glyph as tennis.racket', () => {
    expect(cal).toContain('case "lesson": color = Color.epRole(EP.green, dark: .blue); icon = "tennis.racket"')
    expect(cal).not.toContain('icon = "person.fill"')
  })

  it('fills the muted bell in both thread row and settings row', () => {
    expect(inbox).toContain('Image(systemName: "bell.slash.fill")')
    expect(inbox).toContain('muted ? "bell.slash.fill" : "bell"')
  })
})
