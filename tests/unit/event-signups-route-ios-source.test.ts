import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// CTO (a)+(c): Sign-ups reachable ONLY via the explicit row on the camp details page.
const screens = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8');
const student = readFileSync(new URL('../../ios-native/Vamoverse/StudentScreen.swift', import.meta.url), 'utf8');

describe('sign-ups explicit route', () => {
  it('camp details page carries the Manage section row for hosts', () => {
    expect(screens).toMatch(/if page\.viewer\.isHost \{\n\s+Section\(header: SageHeader\("Manage"\)\) \{\n\s+NavigationLink\(value: AppLink\.manageEvent\(id: e\.id, tab: "signups"\)\)/);
    expect(screens).toContain('"Sign-ups & exports"');
    expect(screens).toContain('AppLink.manageEvent(id: e.id, tab: "signups")');
    expect(screens).toContain('"event.signupsExports"');
  });
  it('no other client route opens the sign-ups tab', () => {
    expect(screens).not.toContain('tab: "signups")) { Label("Sign-ups');
    expect(student).toContain('AppLink.event(id: camp.eventId');
    expect(student).not.toContain('tab: "signups"');
  });
});
