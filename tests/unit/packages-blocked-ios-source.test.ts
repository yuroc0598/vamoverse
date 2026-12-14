import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 6.7 item 4 (client): packages.public rows carry the viewer's `blocked`
// ('none'|'byMe'|'byThem', always present server-side, absent on 6.5/older).
// Buy gates on it; page note/Book/Message keep the schedule+provider pair.
const kit = (p: string) => readFileSync(new URL(`../../ios-native/VamoKit/Sources/VamoKit/${p}`, import.meta.url), 'utf8');
const app = (name: string) => readFileSync(new URL(`../../ios-native/Vamoverse/${name}`, import.meta.url), 'utf8');

describe('packages viewer blocked decode', () => {
  it('carries blocked as an optional row key (absent on old servers decodes nil)', () => {
    expect(kit('PlayerModels.swift')).toContain('public let blocked: String?')
    expect(kit('PlayerModels.swift')).toContain('public struct CreditPackage: Decodable')
  });
});

describe('packages Buy gating', () => {
  it('disables Buy on the row viewer-blocked state as well as the page pair', () => {
    expect(app('ProviderScreen.swift')).toContain('packRow(pack, pairBlocked: pairBlocked || (capabilities.enabled(.reportV3) && PairBlocked(pack.blocked).isBlocked), coach: provider.displayName)')
    expect(app('ProviderScreen.swift')).toContain('.disabled(busy || pairBlocked)')
    expect(app('ProviderScreen.swift')).toContain('PackPay.bookingRefusal(')
    expect(kit('PackPay.swift')).toContain('if !server.isEmpty { return server }')
    expect(kit('PackPay.swift')).toContain('return "You can\'t book \\(coach)."')
  });
});
