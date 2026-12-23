import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const samples = readFileSync(new URL('../../ios-native/VamoKit/Tests/VamoKitTests/InputSamplesTests.swift', import.meta.url), 'utf8');

describe('sign-in codes', () => {
  it('are asked for with their purpose, for signing in and for a new password', () => {
    expect(samples).toContain('Sample(.sendSignInCode, AuthSendCodeInput(phone: "+14155550199", purpose: "signIn"))');
    expect(samples).toContain('Sample(.sendSignInCode, AuthSendCodeInput(phone: "+14155550199", purpose: "resetPassword"))');
  });
});
