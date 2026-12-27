import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');
const perLesson = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PerLessonBooking.swift', import.meta.url), 'utf8');

describe('book another family member on the iPhone', () => {
  it('keeps the booking box and adds the panel for the rest', () => {
    expect(screen).toContain('if pickedPage.hasBookableOthers');
    expect(screen).toContain('"series.bookAnother"');
  })

  it('shows the booked untickable with the line, and blocks them at Next', () => {
    expect(screen).toContain('Booking.openStatuses.contains($0.status)');
    expect(screen).toContain('selected.contains { $0.eligibility?.eligible == false || isBooked($0) }');
  })

  it('keeps the panel for groups with anyone left, never privates', () => {
    expect(perLesson).toContain('var hasBookableOthers: Bool');
    expect(perLesson).toContain('session.kind != "private"');
  })
})
