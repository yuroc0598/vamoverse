import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const auth = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Auth.swift', import.meta.url), 'utf8');
const samples = readFileSync(new URL('../../ios-native/VamoKit/Tests/VamoKitTests/InputSamplesTests.swift', import.meta.url), 'utf8');

describe('OTP verify purpose (build 83 blocker)', () => {
  it('AuthVerifyCodeInput carries purpose alongside phone and code', () => {
    expect(auth).toContain('public struct AuthVerifyCodeInput: Encodable, Sendable {');
    expect(auth).toContain('public let purpose: String');
    expect(auth).toContain('public init(phone: String, code: String, purpose: String)');
  });
  it('sign-in and reset verify payloads are both sampled', () => {
    expect(samples).toContain('Sample(.verifySignInCode, AuthVerifyCodeInput(phone: "+14155550199", code: "000000", purpose: "signIn"))');
    expect(samples).toContain('Sample(.verifySignInCode, AuthVerifyCodeInput(phone: "+14155550199", code: "000000", purpose: "resetPassword"))');
  });
  it('verify purposes match the send-side purposes', () => {
    expect(samples).toContain('Sample(.sendSignInCode, AuthSendCodeInput(phone: "+14155550199", purpose: "signIn"))');
    expect(samples).toContain('Sample(.sendSignInCode, AuthSendCodeInput(phone: "+14155550199", purpose: "resetPassword"))');
  });
});
