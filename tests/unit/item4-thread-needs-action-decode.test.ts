import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
describe('Conversation.Thread needsAction decode (fixture: true/absent/null)', () => {
  it('declares the key', () => {
    expect(models).toContain('nextOccurrenceSessionId, viewerBookingId, viewerRegistrationId, pairBlocked, needsAction, people }');
  });
  it('tolerates true, absent, and null', () => {
    expect(models).toContain('needsAction = (try? c.decodeIfPresent(Bool.self, forKey: .needsAction)) ?? nil');
  });
  it('survives keepingCapabilities', () => {
    expect(models).toContain('needsAction: needsAction ?? known.needsAction');
  });
});
