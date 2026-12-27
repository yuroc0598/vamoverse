import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');
const screen = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');

describe('camp waitlist join on the iPhone (232)', () => {
  it('counts only booking members against the spots', () => {
    expect(signup).toContain('!$0.inviteOpen && $0.waitlist != true');
    expect(signup).toContain('OverbookGuard.notice(ticked: booking.count, spotsLeft: free)');
  })

  it('disables the button instead of dying silently, with untickable stale rows', () => {
    expect(signup).toContain('spotsNotice == nil else { return false }');
    expect(signup).toContain('.disabled((taken || ineligible) && !on)');
  })

  it('shows the waitlist sentence and hides pay until a spot opens', () => {
    expect(signup).toContain('This option is full. You’re joining the waitlist. Nothing is charged.');
    expect(signup).toContain('!usesPaySheet && !anyWaitlist');
    expect(signup).toContain('method: free || anyWaitlist ? nil : payWith?.method,');
  })

  it('draws the book buttons in the white-letter style', () => {
    expect(screen).toContain('.buttonStyle(EPButtonStyle(role: .primary))');
    expect(screen).not.toContain('.buttonStyle(.borderedProminent)');
  })
})
