import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/TodoAttendanceScreen.swift', 'utf8')
const thread = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')

describe('iOS attendance check means absent (22)', () => {
  it('the checkbox list seeds checked from no-show and saves with one tap', () => {
    expect(screen).toContain('status == "no_show"')
    expect(screen).toContain('absent.contains(entry.bookingId)')
    expect(screen).not.toContain('confirmingNoShow')
    expect(screen).not.toContain('confirmationDialog')
  })

  it('an absent player with money back gets a plain line under the name', () => {
    expect(screen).toContain('ifAbsentText(entry)')
    expect(screen).toContain('font(.system(size: 14, weight: .semibold))')
  })
})

describe('iOS who-came faces in To do (22)', () => {
  it('attendance items with data render faces, money and save inline', () => {
    expect(thread).toContain('item.kind == "attendance"')
    expect(thread).toContain('TodoAttendanceFaces(item:')
    expect(thread).toContain('Who came?')
    expect(thread).toContain('accessibilityIdentifier("todo.attendance.faces.save")')
    expect(thread).toContain('accessibilityIdentifier("todo.attendance.face.\\(player.playerId)")')
  })

  it('absent faces go pale with a strong red cross and struck name', () => {
    expect(thread).toContain('.opacity(here ? 1 : 0.6)')
    expect(thread).toContain('Color(hex: 0xA7202D)')
    expect(thread).toContain('Color(hex: 0x2E7D4F)')
  })
})
