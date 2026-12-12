import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const rows = kit('ChatRows.swift')
const inbox = read('InboxScreens.swift')

describe('Strip collapsed row uses short labels, not titles', () => {
  it('maps update kinds to the server short-label table with title fallback', () => {
    expect(rows).toContain('public static func updateShortLabel(_ kind: String?, bookingId: String? = nil) -> String?')
    expect(rows).toContain('case "booking_confirmed": return "lesson booked"')
    expect(rows).toContain('case "payment_sent", "payment_received": return "payment sent"')
    expect(inbox).toContain('UpdateRuns.summary(run.messages.compactMap { ChatRowCopy.updateShortLabel($0.updateKind, bookingId: $0.updateBookingId) ?? $0.updateTitle })')
    expect(inbox).not.toContain('UpdateRuns.summary(run.messages.compactMap(\\.updateTitle))')
  })
})
