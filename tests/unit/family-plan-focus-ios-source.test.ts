import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Dave's Plan path fix: the server carries focus TOP-LEVEL (data.focus,
// sibling of booking/session) in bookings.get and sessions.view — never
// nested in session. Live 16f-4 shape:
// {"skills": ["forehand","serve"], "text": "Forehand, Serve"} (null on hitting).
const screen = readFileSync(new URL('../../ios-native/Vamoverse/BookingScreen.swift', import.meta.url), 'utf8');
const kit = (p: string) => readFileSync(new URL(`../../ios-native/VamoKit/Sources/VamoKit/${p}`, import.meta.url), 'utf8');

describe('family plan top-level focus', () => {
  it('declares top-level focus on both payload models', () => {
    const models = kit('PlayerModels.swift');
    expect(models).toContain('public struct BookingDetail: Decodable')
    expect(models).toContain('public struct SessionPage: Decodable')
    expect(models.match(/public let focus: SessionFocus\?/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  });
  it('reads detail.focus first, then the sessions.view top-level focus', () => {
    expect(screen).toContain('if let focus = detail.focus,')
    expect(screen).toContain('planFocus = page.focus')
    expect(screen).not.toContain('detail.session.focus')
    expect(screen).not.toContain('page.session.focus')
  });
  it('renders read-only chips from the loaded focus', () => {
    expect(screen).toContain('if let focus = planFocus, !(focus.skills ?? []).isEmpty')
    expect(screen).toContain('EventPlanChips(focus: SessionFocus(skills: focus.skills, text: focus.text, canEdit: false)')
  });
});
