import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: connected calendar rows carry Switch + Disconnect (282);
// Switch reopens the same calendar picker as Connect.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('calendar Switch on connected rows (282)', () => {
  it('every connected provider row shows Switch into the picker plus Disconnect', () => {
    const screen = app('CalendarScreen.swift')
    expect(screen).not.toContain('if provider != .apple')
    expect(screen).toContain('Button(CalendarSyncCopy.switch) { Task { await connect(provider) } }')
    expect(screen).toContain('.accessibilityIdentifier("calendar.\\(provider.rawValue).switch")')
    expect(screen).toContain('.accessibilityIdentifier("calendar.\\(provider.rawValue).disconnect")')
    expect(screen).toContain('.accessibilityIdentifier("calendar.\\(provider.rawValue).connect")')
    expect(screen).toContain('.navigationDestination(item: $choosing) { provider in')
    expect(screen).toContain('CalendarChooseScreen(provider: provider, calendars: apple.calendars, activeTitle: activeTitle(provider)')
    const copy = kit('CalendarSync.swift')
    expect(copy).toContain('public static let `switch` = "Switch"')
    expect(copy).toContain('public static let disconnectTitle = "Disconnect calendar?"')
    expect(copy).toContain('public static let disconnectMessage = "Your bookings stay in Vamoverse."')
  })
})
