import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Camp-day Edit/Cancel use the event id class (no session row exists for days).
const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('camp-day Edit/Cancel id class', () => {
  it('Edit opens the event editor for event pages, the session form otherwise', () => {
    expect(screen).toContain('editLink = .editEvent(id: eventId)');
    expect(screen).toContain('navigator.open(link, isProvider: true)');
    expect(screen).toContain('EditSessionForm(session: data.view, roster: data.roster, reload: reload)');
  });
  it('day cancel posts events.cancelDay with (eventId, day id)', () => {
    expect(screen).toContain('.cancelEventDay, EventDayInput(eventId: eventId, dayId: data.view.id, reason:');
    expect(screen).toContain('CampCancelSheet(model: CampCancelModel.model(question: question');
  });
});
