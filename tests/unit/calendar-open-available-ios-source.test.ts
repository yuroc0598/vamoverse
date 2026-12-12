import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')

describe('open Available block sheet (271)', () => {
  it('open unbooked sessions route to the Available sheet, not details', () => {
    expect(coach).toContain('if item.open, item.link.sessionId != nil')
    expect(coach).toContain('.accessibilityIdentifier("calendar.openAvailable")')
    expect(grid).toContain('if let item, item.open, item.link.sessionId != nil, let open = onOpenSession')
    expect(grid).toContain('.accessibilityIdentifier("calendar.gridOpenAvailable")')
  })
  it('the sheet shows Available with the date line, Edit time and Remove', () => {
    expect(coach).toContain('EPModalTitleBand(title: "Available", close: done)')
    expect(coach).toContain('.accessibilityIdentifier("calendar.openAvailableSheet")')
    expect(coach).toContain('.accessibilityIdentifier("calendar.openAvailable.edit")')
    expect(coach).toContain('.accessibilityIdentifier("calendar.openAvailable.remove")')
    expect(coach).toContain('EPModalTitleBand(title: "Edit time", close: { editing = false })')
    expect(coach).toContain('try await session.api.run(.sessionsUpdate, input)')
    expect(coach).toContain('try await session.api.run(.sessionsCancel, CancelSessionInput(sessionId: sid, reason: nil))')
  })
})
  it('repeating sessions confirm removal with Just this time', () => {
    expect(coach).toContain('.confirmationDialog("Remove available time?", isPresented: $confirmingRemove')
    expect(coach).toContain('Button("Just this time", role: .destructive)')
  })

  it('the Edit sheet carries court, Once/Every week and Remove Every week', () => {
    expect(coach).toContain('CourtPicker(courtId: $courtId, place: $courtPlace,')
    expect(coach).toContain('.accessibilityIdentifier("calendar.openAvailable.court")')
    expect(coach).toContain('.accessibilityIdentifier("calendar.openAvailable.repeat")')
    expect(coach).toContain('input.repeatChoice = repeatWeekly ? "every_week" : "once"')
    expect(coach).toContain('try await session.api.run(.sessionsRemoveSeries, RemoveSeriesInput(sessionId: sid))')
    expect(coach).toContain('Button("Every week", role: .destructive)')
  })
