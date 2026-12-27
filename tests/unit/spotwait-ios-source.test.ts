import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const events = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Events.swift', import.meta.url), 'utf8');
const ops = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Operations.generated.swift', import.meta.url), 'utf8');
const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('../../ios-native/Vamoverse/PackPaySheet.swift', import.meta.url), 'utf8');
const todo = readFileSync(new URL('../../ios-native/Vamoverse/TodoThreadScreen.swift', import.meta.url), 'utf8');

describe('lost camp spot on the iPhone (spot-taken)', () => {
  it('joins the waitlist through the new call', () => {
    expect(ops).toContain('joinRegistrationWaitlist", method: .post, path: "/v1/registrations/{registrationId}/join-waitlist"');
    expect(events).toContain('public static var joinRegistrationWaitlist: Self');
    expect(events).toContain('public let paymentStopped: PaymentStopped?');
    expect(events).toContain('public let waitlistPosition: Int?');
  })

  it('routes stopped payments to the sign-up screen', () => {
    expect(sheet).toContain('openStoppedScreen(error)');
    expect(todo).toContain('checkoutRegistrationId');
  })

  it('shows the stopped sentence, refund and join on the sign-up screen', () => {
    expect(signup).toContain('"registration.stopped"');
    expect(signup).toContain('We refunded your payment in full.');
    expect(signup).toContain('"Join the waitlist"');
    expect(signup).toContain('on the waitlist."');
    expect(signup).toContain('if d.canJoinWaitlist != false {');
    expect(events).toContain('public let canJoinWaitlist: Bool?');
  })
})
