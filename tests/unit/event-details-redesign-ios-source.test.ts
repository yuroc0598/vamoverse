import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
const views = readFileSync(new URL('../../ios-native/Vamoverse/EventSummaryViews.swift', import.meta.url), 'utf8');
const session = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');
const camp = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8');
const logic = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/ClassWaitlistLogic.swift', import.meta.url), 'utf8');

describe('event details redesign (build 83 slice B)', () => {
  it('type theme covers all five kinds with calendar colors and icons', () => {
    for (const key of ['"lesson"', '"group_lesson"', '"hitting"', '"camp"', '"tournament"']) {
      expect(views).toContain(key);
    }
    expect(views).toContain('KindStyle.typeColor(styleKey(kind))');
    expect(views).toContain('KindStyle(styleKey(kind)).icon');
    expect(views).toContain('"match": "tournament"');
  });
  it('summary card carries type, title, time, duration chip and map-pin place', () => {
    for (const id of ['eventSummary.card', 'eventSummary.type', 'eventSummary.place', 'eventSummary.duration']) {
      expect(views).toContain(`"${id}"`);
    }
    expect(views).toContain('minutes >= 120');
    expect(views).toContain('mappin.and.ellipse');
    expect(views).toContain('arrow.up.right');
  });
  it('coach details keep shell pins and gain summary, day chips, meter and move', () => {
    for (const id of ['eventDetails.title', 'eventDetails.subtitle', 'eventDetails.edit', 'eventDetails.dayChips', 'eventDetails.move']) {
      expect(shell).toContain(`"${id}"`);
    }
    expect(shell).toContain('EventSummaryCard(');
    expect(shell).toContain('CapacityMeter(taken: meterTaken');
    expect(shell).toContain('AppLink.manageSession(id: day.id)');
    expect(shell).toContain('CoachMoveSheet(sessionId: data.view.eventId == nil ? data.view.id : nil');
    expect(shell).toContain('EPButtonStyle(role: .primary))');
  });
  it('capacity meter reads taken/capacity with dots, bar, spots-left and waitlist', () => {
    for (const id of ['capacityMeter', 'capacityMeter.dots', 'capacityMeter.bar', 'capacityMeter.foot']) {
      expect(views).toContain(`"${id}"`);
    }
    expect(views).toContain('of \\(capacity) booked');
    expect(views).toContain('spots left');
    expect(logic).toContain('waiting > 0 ? "\\(waiting) on waitlist" : nil');
  });
  it('learner session keeps price rows and gains summary plus people card', () => {
    expect(session).toContain('EventSummaryCard(');
    expect(session).toContain('SessionPeopleCard(');
    expect(session).toContain('session.row.policy');
    expect(session).toContain('Labels.shared.bookingStatus(active.status)');
    expect(views).toContain('"session.people.coach"');
  });
  it('camp public page shows the type icon in kind color', () => {
    expect(camp).toContain('EventKindTheme.icon(e.kind)');
    expect(camp).toContain('"event.typeLine"');
  });
});
