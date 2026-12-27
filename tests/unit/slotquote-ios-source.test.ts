import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const client = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/APIClient.swift', import.meta.url), 'utf8');

describe('open-time pay options on the iPhone (slot quote)', () => {
  it('repeats a lost read once, never a write', () => {
    expect(client).toContain('retryReadOnce(method:');
    expect(client).toContain('.networkConnectionLost');
    expect(client).toContain('"quote", "quotes", "preview", "search"');
  })
})
