import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const signup = readFileSync(new URL('../../ios-native/Vamoverse/EventSignup.swift', import.meta.url), 'utf8');
const headline = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/CheckoutReturn.swift', import.meta.url), 'utf8');

describe('small ones on the iPhone (182, 236)', () => {
  it('236: the sign-up form never pre-ticks a child', () => {
    expect(signup).toContain('_playerIds = State(initialValue: wanted)');
    expect(signup).not.toContain('pickable.count == 1 ? pickable');
  })

  it('182: a cancelled card booking headline carries the refund with the fee split', () => {
    expect(headline).toContain('went back to your card');
    expect(headline).toContain('card fee');
    expect(headline).toContain('detail.booking.payMethod == "card"');
  })
})
