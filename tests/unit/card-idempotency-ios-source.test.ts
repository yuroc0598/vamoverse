import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(new URL('../../ios-native/Vamoverse/PackPaySheet.swift', import.meta.url), 'utf8');

describe('card idempotency on the iPhone (103, 204)', () => {
  it('sends one key per sheet on every card call', () => {
    expect(sheet).toContain('@State private var requestId = UUID().uuidString.lowercased()');
    expect(sheet.match(/idempotencyKey: requestId/g)?.length).toBe(7);
    expect(sheet.match(/try await spotCheckout\(pay\)/g)?.length).toBe(2);
  })

  it('takes a new key only after an answer without a link or a pack that changed its price, else the server repeats that answer', () => {
    const spot = sheet.slice(sheet.indexOf('private func spotCheckout'), sheet.indexOf('private func legacyCardCheckout'));
    const pack = sheet.slice(sheet.indexOf('private func packPriceChanged'), sheet.indexOf('private func sentFailed'));
    expect(sheet.match(/requestId = UUID\(\)/g)?.length).toBe(3);
    expect(pack).toMatch(/guard error\.reason == "amount_changed" else \{ return false \}\s+requestId = UUID\(\)/);
    expect(pack.match(/requestId = UUID\(\)/g)).toHaveLength(1);
    expect(spot.indexOf('return url')).toBeGreaterThan(0);
    expect(spot.indexOf('requestId = UUID()')).toBeGreaterThan(spot.indexOf('return url'));
    expect(spot).toContain('toasts.warn(line, seconds: 8)');
    expect(sheet).toMatch(/spotCheckout\(pay\) else \{\s+await load\(\)\s+if quote\?\.payOptions\.contains\(where: \{ \$0\.method == method \}\) == true \{ self\.method = method \}/);
  })
})
