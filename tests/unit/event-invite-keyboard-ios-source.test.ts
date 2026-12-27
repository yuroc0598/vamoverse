import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The number pad has no Return and can cover the inline pill: the keyboard
// toolbar always offers the Invite action + Done to dismiss.
const search = readFileSync(new URL('../../ios-native/Vamoverse/EventInviteSearch.swift', import.meta.url), 'utf8');

describe('invite keyboard toolbar', () => {
  it('field is focus-managed with a keyboard bar (Invite + Done, 44pt)', () => {
    expect(search).toContain('@FocusState private var fieldFocused: Bool');
    expect(search).toContain('.focused($fieldFocused)');
    expect(search).toContain('ToolbarItemGroup(placement: .keyboard)');
    expect(search).toContain('"event.invite.keyboardGo"');
    expect(search).toContain('"event.invite.keyboardDone"');
    expect(search).toContain('.frame(minWidth: 44, minHeight: 44)');
  });
  it('keyboard Invite mirrors the inline pill paths', () => {
    expect(search).toContain('await onInvitePhone(String((EventInviteFilter.phoneDigits(query)');
    expect(search).toContain('await onInvite(suggestions[0])');
  });
});
