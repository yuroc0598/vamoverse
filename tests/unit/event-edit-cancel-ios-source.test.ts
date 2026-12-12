import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Camp-day Edit/Cancel use the event id class (no session row exists for days).
const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('camp-day Edit/Cancel id class', () => {
  it('Edit opens the event editor for event pages, the series editor otherwise', () => {
    expect(screen).toContain('navigator.open(.editEvent(id: eventId)');
    expect(screen).toContain('navigator.open(.offering(id: data.view.offeringId)');
  });
  it('day cancel posts events.cancelDay with (eventId, day id)', () => {
    expect(screen).toContain('.eventsCancelDay, EventDayInput(eventId: eventId, dayId: data.view.id)');
    expect(screen).toContain('title: EventCancelCopy.dayTitle(day: cancelDayLabel)');
  });
});
