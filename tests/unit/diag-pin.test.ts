import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// VAMO_DIAG privacy probe (mount vs gate vs get, one AX dump).
const me = readFileSync(new URL('../../ios-native/Vamoverse/MeScreen.swift', import.meta.url), 'utf8');
const sec = readFileSync(new URL('../../ios-native/Vamoverse/PrivacyFindBySection.swift', import.meta.url), 'utf8');

describe('privacy diag probe', () => {
  it('mount marker in PrivacyContent', () => {
    expect(me).toContain('me.privacy.mount');
  });
  it('diag element tracks caps + get steps', () => {
    expect(sec).toContain('me.privacy.diag');
    expect(sec).toContain('mounted:1 caps:');
    expect(sec).toContain('get:ok');
    expect(sec).toContain('get:err:');
    expect(sec).toContain('get:skipped');
  });
  it('get failure no longer hides silently (typed catch)', () => {
    expect(sec).toContain('} catch let e {');
  });
});
