import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const events = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Events.swift', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('../../ios-native/Vamoverse/DeclineInviteSheet.swift', import.meta.url), 'utf8');
const screens = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8');
const todo = readFileSync(new URL('../../ios-native/Vamoverse/TodoThreadScreen.swift', import.meta.url), 'utf8');

describe('decline camp invite question on the iPhone', () => {
  it('asks with preview days and declines with its version', () => {
    expect(sheet).toContain('previewDeclineRegistrationInvite');
    expect(sheet).toContain('version: current.version');
    expect(sheet).toContain('declinePreview');
    expect(sheet).toContain('What changed');
  })

  it('opens from To do and from the invited row on the event page', () => {
    expect(todo).toContain('events.declineInvite');
    expect(screens).toContain('event.invite.decline');
  })

  it('opens the sign-up with the invited person picked from the row that says confirm, not the same page again', () => {
    const row = screens.slice(screens.indexOf('ForEach(page.myRegistrations)'), screens.indexOf('event.invite.decline'));
    const [confirm, rest] = [row.indexOf('event.invite.confirm'), row.indexOf('AppLink.registration(id: r.id')];
    expect(row).toContain('if r.status == "invited", page.viewer.eligible {');
    expect(row).toContain('signingUp = SignUpRequest(page: page, playerIds: [r.playerId].compactMap { $0 }, optionId: r.optionId)');
    expect(confirm).toBeGreaterThan(0);
    expect(rest).toBeGreaterThan(confirm);
  })

  it('words the question per the playbook', () => {
    expect(events).toContain("invite for both days?");
    expect(events).toContain('someone else can have the spot');
  })
})
