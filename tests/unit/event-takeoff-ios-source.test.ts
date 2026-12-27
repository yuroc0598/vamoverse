import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(new URL('../../ios-native/Vamoverse/EventTakeoffSheet.swift', import.meta.url), 'utf8');
const menu = readFileSync(new URL('../../ios-native/Vamoverse/EventPlayerMenuSheet.swift', import.meta.url), 'utf8');
const cmds = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EventDetailsCommands.swift', import.meta.url), 'utf8');

describe('coach take-off on the iPhone (F281)', () => {
  it('previews and sends day take-off with one reason', () => {
    expect(cmds).toContain('previewTakeoffDays');
    expect(cmds).toContain('takeoffRegistrationDays');
    expect(sheet).toContain('.previewTakeoffDays, TakeoffDaysPreviewInput(registrationId: registrationId, dayIds: Array(want))');
    expect(sheet).toContain('.takeoffRegistrationDays, TakeoffDaysInput(registrationId: registrationId, dayIds: Array(picked)');
  })

  it('picks days, asks one reason, and confirms per-day money', () => {
    expect(sheet).toContain('event.takeoff.day.');
    expect(sheet).toContain('MoveReasonField(reasons: MoveReasonList.ordered');
    expect(sheet).toContain('event.takeoff.money.');
    expect(sheet).toContain('Text("\\(day.dayLabel) · \\(day.moneyText)")');
    expect(sheet).not.toContain('refundedCents');
    expect(sheet).toContain('event.takeoff.go');
    expect(sheet).toContain('coachFirst: EventPlayerStatus.reasonReader(entry: entry), missingReason: missingReason)');
    expect(sheet).not.toContain('coachFirst: ""');
  })

  it('sends once with a sheet key and refreshes after failure', () => {
    expect(sheet).toContain('@State private var requestId = UUID().uuidString.lowercased()');
    expect(sheet).toContain('guard !busy else { return }');
    expect(sheet).toContain('idempotencyKey: requestId');
    expect(sheet).toContain('await loadPreview()\n            return');
    expect(sheet).toContain('guard !Task.isCancelled, want == picked else { return }');
  })

  it('opens take-off from Remove when camp days exist', () => {
    expect(menu).toContain('takeoffDays != nil && entry.registrationId != nil');
    expect(menu).toContain('EventTakeoffSheet(entry: entry, days: days, timeZone: timeZone)');
  })
})
