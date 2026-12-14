import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Pairwise block surfaces (Report v3): pair state from `blocked`, gated by
// capabilities reportV3 (fail-closed: off/fail/unset ⇒ 6.5 behavior).
const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PairBlock.swift', import.meta.url), 'utf8');
const caps = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/Capabilities.swift', import.meta.url), 'utf8');
const store = readFileSync(new URL('../../ios-native/Vamoverse/CapabilitiesStore.swift', import.meta.url), 'utf8');
const provider = readFileSync(new URL('../../ios-native/Vamoverse/ProviderScreen.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
const profiles = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayersFind.swift', import.meta.url), 'utf8');

describe('pairwise block surfaces', () => {
  it('PairBlocked reads none/byMe/byThem, absent ⇒ none', () => {
    expect(kit).toContain("case none");
    expect(kit).toContain("case byMe");
    expect(kit).toContain("case byThem");
    expect(kit).toContain('PairBlocked(rawValue: raw ?? "") ?? .none');
  });
  it('reportV3 capability fail-closed', () => {
    expect(caps).toContain('public var reportV3: Bool');
    expect(store).toContain('case .reportV3: return current.reportV3');
  });
  it('read structs carry tolerant blocked', () => {
    expect(models).toContain('public let blocked: String?');
    expect(profiles).toContain('public let blocked: String?');
  });
  it('coach page gates on pair state (frame 22)', () => {
    expect(provider).toContain('PairBlocked(data.schedule.blocked ?? provider.blocked).isBlocked');
    expect(provider).toContain('capabilities.enabled(.reportV3)');
    expect(provider).toContain('PairBlocked(data.schedule.blocked ?? provider.blocked) == .byMe ? "You can’t book, invite or message \\(provider.displayName). To undo this, unblock them in chat Settings." : "You can’t book or message \\(provider.displayName)."');
    expect(provider).toContain('"provider.blockedNote"');
  });
  it('page controls disable at 40% (tap audit)', () => {
    expect(provider).toContain('.opacity(pairBlocked ? 0.4 : 1)');
    expect(provider).toContain('packRow(pack, pairBlocked: pairBlocked || (capabilities.enabled(.reportV3) && PairBlocked(pack.blocked).isBlocked), coach: provider.displayName)');
  });
  it('neutral write toast helper', () => {
    expect(kit).toContain('You can’t book \\(name).');
  });
});
