import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// P0 c14c2: dead Privacy switches — every switch on the Privacy screen is the
// proven Button-based SwitchButton (6.5 chat-Settings pattern), never a raw
// SwiftUI Toggle. Each channel carries its AX label.
const me = readFileSync(new URL('../../ios-native/Vamoverse/MeScreen.swift', import.meta.url), 'utf8');
const sec = readFileSync(new URL('../../ios-native/Vamoverse/PrivacyFindBySection.swift', import.meta.url), 'utf8');

describe('privacy switches are SwitchButtons (P0)', () => {
  it('no raw Toggle on the Privacy screen', () => {
    expect(me).not.toContain('Toggle("Show your name and photo in new groups"');
    expect(sec).not.toContain('Toggle(');
  });
  it('show-name row flips optimistically through the proven control', () => {
    expect(me).toContain('SwitchButton(on: choice.shown, action: { pick(!choice.shown) }');
    expect(me).toContain('"me.showNameInNewGroups"');
  });
  it('each find-by channel uses SwitchButton with its AX label', () => {
    for (const ax of ['Who can find you by name', 'Who can find you by phone number', 'Who can find you by email']) {
      expect(sec).toContain(`axLabel: "${ax}"`);
    }
    expect(sec).toContain('SwitchButton(on: on, action: { Task { await save(!on) } }');
  });
});

describe('privacy section I/You table-v4 copy', () => {
  it('header, empty-state and helper in You-form', () => {
    expect(sec).toContain('AccountSectionTitle(text: "How people can find you")');
    expect(sec).not.toContain('No one can find you right now');
    expect(sec).toContain('searching for that detail won\u2019t find you. People you already chat with or book with can still reach you.');
    expect(sec).not.toContain('How people can find me');
    expect(sec).not.toContain('find me right now');
  });
});
