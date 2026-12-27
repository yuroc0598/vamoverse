import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(new URL('../../ios-native/Vamoverse/PackPaySheet.swift', import.meta.url), 'utf8');
const booking = readFileSync(new URL('../../ios-native/Vamoverse/BookingScreen.swift', import.meta.url), 'utf8');

describe('Zelle sent flow on base 14 (205b)', () => {
  it('pre-picks the server-suggested way, first otherwise', () => {
    expect(sheet).toContain('method = quote?.suggestedMethod ?? quote?.payOptions.first?.method');
  })

  it('shows the claim label and hides Pay while sent', () => {
    expect(booking).toContain('if let claim = claimLabel { return (claim, .unpaid) }');
    expect(booking).toContain('claimLabel == nil');
  })

  it('settles a $0 sheet instead of offering Report $0', () => {
    expect(sheet).toContain('if case .balance = source, quote.amountCents == 0 {');
    expect(sheet).toContain('"packs.pay.settled"');
  })

  it('treats the sent state as shown above in the pay card', () => {
    expect(booking).toContain('|| claimLabel != nil');
  })
})
