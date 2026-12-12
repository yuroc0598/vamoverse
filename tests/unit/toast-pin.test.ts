import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// CTO ruling: toast max width 330 (spec v5.1), text wraps (lineLimit 4, centered).
const sys = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EmeraldPearlSystem.swift', import.meta.url), 'utf8');
const view = readFileSync(new URL('../../ios-native/Vamoverse/Toasts.swift', import.meta.url), 'utf8');

describe('toast width cap', () => {
  it('maxWidth 330, wraps without clipping', () => {
    expect(sys).toContain('public static let toastMaxWidth = 330.0');
    expect(view).toContain('.lineLimit(4)');
    expect(view).toContain('.multilineTextAlignment(.center)');
  });
});
