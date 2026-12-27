import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/SessionCancelQuestion.swift', import.meta.url), 'utf8');

describe('refund lines on the iPhone (if arrived)', () => {
  it('names the unarrived direct refund and hides unknown ways', () => {
    expect(kit).toContain('if it arrived.');
    expect(kit).toContain('case "nothing":');
    expect(kit).toContain('default: return ""');
  })
})
