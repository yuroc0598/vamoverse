import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// B-lite invites: sessions -> bookings.*, camps -> events.*. No stubs, no unwired controls.
const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
const search = readFileSync(new URL('../../ios-native/Vamoverse/EventInviteSearch.swift', import.meta.url), 'utf8');
const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EventDetailsCommands.swift', import.meta.url), 'utf8');

describe('B-lite invite wiring', () => {
  it('session name invite calls bookings.invite with a success toast', () => {
    expect(kit).toContain('public static var inviteToSession: Self { .init(.inviteToSession) }');
    expect(screen).toContain('.inviteToSession,');
    expect(screen).toContain('SessionInviteInput(sessionId: data.view.id, playerId: client.playerId)');
  });
  it('session phone invite calls bookings.invitePhone only on one-time sessions', () => {
    expect(kit).toContain('public static var invitePhoneToSession: Self { .init(.invitePhoneToSession) }');
    expect(screen).toContain('guard data.view.oneTime == true else { return }');
    expect(screen).toContain('phoneInviteEnabled');
    expect(search).toContain('if isPhone, phoneEnabled {');
  });
  it('no stub toast remains on any invite path', () => {
    expect(screen).not.toContain('Invite sending arrives with the BE1 endpoint.');
    expect(screen).not.toContain('Text invites arrive with the BE1 endpoint.');
  });
  it('layout fix: fixed-height field row above z-ordered rows', () => {
    expect(search).toContain('.frame(height: 44)');
    expect(search).toContain('.zIndex(1)');
    expect(search).toContain('"event.invite.searchRow"');
  });
});
