import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const families = readFileSync('ios-native/VamoKit/Sources/VamoKit/StudentFamilies.swift', 'utf8')
const screen = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')

describe('lapsed-student parity (fix #11)', () => {
  it('defines the lapsed predicate: no upcoming and a last session 30+ days ago', () => {
    expect(families).toContain('case all, lapsed')
    expect(families).toContain('case .lapsed: "Not back in 30+ days"')
    expect(families).toContain('public static func isLapsed(_ client: Client, now: Date = Business.now()) -> Bool')
    expect(families).toContain('now.timeIntervalSince(last) >= 30 * 86400')
  })

  it('writes one Next or Last line per row, with the hitter wording from the roster', () => {
    expect(families).not.toContain('parts.append("Nothing booked")')
    expect(screen).toContain('StudentFamilies.scheduleLine(client, timeZone: timeZone, hitting: hitting)')
  })

  it('adds the lapsed row last in the More menu with its own filter id', () => {
    const menuStart = screen.indexOf('if moreOpen {')
    const menu = screen.slice(menuStart, menuStart + 4000)
    expect(menu).toContain('.accessibilityIdentifier("students.filter.lapsed")')
    expect(menu).toContain('filter = .lapsed; groupId = nil; kindFilter = nil; moreOpen = false')
    expect(menu).toContain('StudentFamilies.Filter.lapsed.label')
    expect(menu.indexOf('students.filter.lapsed')).toBeGreaterThan(menu.indexOf('students.more.'))
    expect(screen).toContain('filter == .lapsed')
  })
})
