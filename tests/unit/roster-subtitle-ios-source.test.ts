import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')
const families = readFileSync('ios-native/VamoKit/Sources/VamoKit/StudentFamilies.swift', 'utf8')
const order = readFileSync('ios-native/VamoKit/Sources/VamoKit/StudentOrder.swift', 'utf8')
const format = readFileSync('ios-native/VamoKit/Sources/VamoKit/Formatting.swift', 'utf8')

describe('roster subtitle Next/Last (build #7)', () => {
  it('decodes the server lastEndedAt field and tolerates its absence', () => {
    expect(models).toContain('public let lastEndedAt: Date?')
    expect(models).toContain('case status, notes, upcoming, lastSessionAt, lastEndedAt, nextSessionAt, owedCents, groups')
    expect(models).toContain('lastEndedAt = try c.decodeIfPresent(Date.self, forKey: .lastEndedAt)')
  })

  it('formats Next with weekday, month day and time', () => {
    expect(format).toContain('public static func weekdayMonthDayTime(_ date: Date, timeZone: String) -> String')
    expect(families).toContain('Next: \\(VamoFormat.weekdayMonthDayTime(when, timeZone: timeZone))')
    expect(order).toContain('Next: \\(VamoFormat.weekdayMonthDayTime(when, timeZone: timeZone))')
  })

  it('shows one line: Next when something is upcoming, else the last lesson or session', () => {
    expect(families).toContain('client.lastEndedAt ?? client.lastSessionAt')
    expect(families).toContain('hitting ? "Last session" : "Last lesson"')
    expect(families).not.toContain('parts.append("Nothing booked")')
    expect(families).not.toContain('parts.append("Last: none yet")')
    expect(families).not.toContain('return parts.joined(separator: " · ")')
  })

  it('takes now from the business clock, never the wall clock', () => {
    expect(families).toContain('now: Date = Business.now()')
    expect(families).not.toContain('now: Date = Date()')
    expect(order).toContain('case .at(let when): return when >= now')
    expect(families).toContain('StudentOrder.hasNextLesson(client, now: now)')
    expect(families).toContain('public static func scheduleLine(_ client: Client, timeZone: String, hitting: Bool = false, now: Date = Business.now()) -> String?')
    expect(order).toContain('public static func text(_ client: Client, timeZone: String, now: Date = Business.now())')
  })
})
