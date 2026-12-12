import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// E1b: focus toast copies EventDayScreen (mock ux-tour.html:2121) — once per day.
const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
const day = readFileSync(new URL('../../ios-native/Vamoverse/EventDayScreen.swift', import.meta.url), 'utf8');

describe('event focus toast (E1b)', () => {
  it('uses the mock copy, told once per day', () => {
    expect(screen).toContain('Saved. Families see it on this day.');
    expect(screen).not.toContain('Focus updated.');
    expect(screen).toContain('focusTold');
    expect(screen).toMatch(/if !focusTold \{ focusTold = true; toasts\.success\("Saved\. Families see it on this day\."\) \}/);
  });
  it('matches the EventDayScreen told-once shape', () => {
    expect(day).toContain('if !told { told = true; toasts.success("Saved. Families see it on this day.") }');
  });
});
