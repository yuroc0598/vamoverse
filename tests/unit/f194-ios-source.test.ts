import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');

describe('class pay total follows the live quote (F194)', () => {
  it('hides the static option total while the quote owns it', () => {
    expect(screen).toContain('if !creditPays, let chosen, quote == nil || full {');
  })
})
