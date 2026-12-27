import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// E3 camp-day Cancel dialog (UX locked spec, mock cancelDayDlg).
const kit = (n: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${n}`, 'utf8')
const app = (n: string) => readFileSync(`ios-native/Vamoverse/${n}`, 'utf8')

describe('E3 cancel-day copy builder', () => {
  const copy = kit('EventCancelCopy.swift')
  it('day + session titles per spec', () => {
    expect(copy).toContain('"Cancel everything on \\(day)?"')
    expect(copy).toContain('"Cancel \\(event) on \\(day)?"')
  })
  it('body sentences in spec order (day info, told, card, manual, unpaid)', () => {
    expect(copy).toContain('"\\(event) day \\(dayOrdinal) at \\(time)."')
    expect(copy).toContain('No one is booked yet.')
    expect(copy).toContain('families will be told')
    expect(copy).toContain('paid by card get')
    expect(copy).toContain('paid by Venmo or Zelle: You\'ll need to send the refund yourself."')
    expect(copy).toContain('hadn\'t paid yet, so there\'s nothing to refund."')
  })
  it('post-confirm toast, no client-side group post', () => {
    expect(copy).toContain('"Cancelled. Everyone is told."')
    expect(copy).not.toContain('groupPost')
  })
})

describe('E3 cancel-day dialog wiring', () => {
  const screen = app('EventDetailsScreen.swift')
  it('session cancels use the reason sheet, day cancels use the camp sheet', () => {
    expect(screen).toContain('SessionCancelSheet(sessionId: data.view.id, title: data.view.title, dayLabel: cancelDayLabel')
    expect(screen).toContain('CampCancelSheet(model: CampCancelModel.model(question: question')
    expect(screen).toContain('onConfirm: { reason, note in Task { await cancelDay(eventId: eventId, reason: reason, note: note, version: question.version) } }')
    expect(screen).toContain('Button("Cancel day", role: .destructive)')
  })
  it('day confirm toasts UX copy and opens Calendar day view (server posts)', () => {
    expect(screen).toContain('EventCancelCopy.cancelledToast')
    expect(screen).toContain('.coachCalendar(view: "day")')
  })

})
