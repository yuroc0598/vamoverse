import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Spec v4: the menu sheet's title band is full-bleed to the sheet edges — it
// must not sit inside any horizontally-padded container (band x47-780 inside
// sheet x16-811 = the old 15.5pt/side inset from the outer content padding).
const sheet = readFileSync(new URL('../../ios-native/Vamoverse/EventPlayerMenuSheet.swift', import.meta.url), 'utf8');

describe('event menu band full-bleed', () => {
  it('the mint header is a direct child of the unpadded outer stack', () => {
    const outer = sheet.indexOf('VStack(alignment: .leading, spacing: 0) {');
    expect(outer).toBeGreaterThan(-1);
    const headerBg = sheet.indexOf('.background(EP.headerMint)');
    expect(headerBg).toBeGreaterThan(outer);
    // The first full-content padding sits on the inner buttons stack, AFTER
    // the band: nothing pads between the sheet edge and the band.
    const buttonsStack = sheet.indexOf("VStack(alignment: .leading, spacing: 8) {", outer);
    expect(buttonsStack).toBeGreaterThan(headerBg);
    const firstPad = sheet.indexOf('.padding()');
    expect(firstPad).toBeGreaterThan(buttonsStack);
  });
  it('event Cancel / Cancel-day stay native dialogs (no band to bleed)', () => {
    const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
    expect(screen).toContain('.confirmationDialog(');
  });
});
