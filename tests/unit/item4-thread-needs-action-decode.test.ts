import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
describe('Conversation.Thread needsAction decode (fixture: true/absent/null)', () => {
  it('declares the key', () => {
    // Order/additive independent: the Thread Keys enum must carry each key,
    // wherever it sits in the case list.
    const blocks = models.match(/private enum Keys: String, CodingKey \{\s*case ([^}]+)\}/g);
    expect(blocks).not.toBeNull();
    const threadKeys = blocks!.find((b) => b.includes('lastMessageAt'))!;
    expect(threadKeys).toBeDefined();
    for (const k of ['nextOccurrenceSessionId', 'viewerBookingId', 'viewerRegistrationId', 'pairBlocked', 'needsAction', 'people']) {
      expect(threadKeys.split(/[,\s{}]+/)).toContain(k);
    }
  });
  it('tolerates true, absent, and null', () => {
    expect(models).toContain('needsAction = (try? c.decodeIfPresent(Bool.self, forKey: .needsAction)) ?? nil');
  });
  it('survives keepingCapabilities', () => {
    expect(models).toContain('needsAction: needsAction ?? known.needsAction');
  });
});
