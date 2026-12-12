import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Settings → Privacy → "How people can find me" (mock-verbatim copy,
// per-channel switches on me.privacy.get/set, fail-closed without the
// app.capabilities privacy gate).
const me = readFileSync(new URL('../../ios-native/Vamoverse/MeScreen.swift', import.meta.url), 'utf8');
const sec = readFileSync(new URL('../../ios-native/Vamoverse/PrivacyFindBySection.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PrivacyFindBy.swift', import.meta.url), 'utf8');
const caps = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Capabilities.swift', import.meta.url), 'utf8');

describe('privacy find-by switches', () => {
  it('section mounts under the visibility card', () => {
    expect(me).toContain('PrivacyFindBySection(overall: data.details.findVisibility)');
  });
  it('mock-verbatim copy', () => {
    for (const s of ['How people can find you',
      'won’t find you. People you already chat with or book with can still reach you.']) {
      expect(sec).toContain(s);
    }
    for (const id of ['me.privacy.name', 'me.privacy.phone', 'me.privacy.email']) {
      expect(sec).toContain(`"${id}"`);
    }
  });
  it('fail-closed without the capability gate', () => {
    expect(caps).toContain('public var privacy: Bool');
    expect(sec).toContain('guard caps.privacy else { return }');
  });
  it('switch ON/OFF maps to everyone/none with revert', () => {
    expect(sec).toContain('let next: FindByLevel = on ? .everyone : .none');
    expect(sec).toContain('row = result ?? current');
  });
  it('kids note reads hasJunior/juniorNames', () => {
    expect(sec).toContain('Kids are never searchable. This always applies to');
    expect(sec).toContain('hasJunior');
  });
  it('command shapes', () => {
    expect(models).toContain('.init("me.privacy.get")');
    expect(models).toContain('.init("me.privacy.set")');
    expect(models).toContain('case everyone');
    expect(models).toContain('case connections');
    expect(models).toContain('case none');
  });
});
