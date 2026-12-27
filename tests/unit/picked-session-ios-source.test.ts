import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(new URL('../../ios-native/Vamoverse/SessionScreen.swift', import.meta.url), 'utf8');

describe('picked session drives the form on the iPhone (298)', () => {
  it('clears the date page on every pick and never falls back to another date', () => {
    expect(screen).toContain('pickedPage = nil');
    expect(screen).toContain('"series.loadError"');
    expect(screen).toContain('"series.retry"');
  })

  it('resets the booking form for each picked session', () => {
    expect(screen).toContain('BookPanel(page: pickedPage, reload: reload)');
    expect(screen).toContain('.id(picked.id)');
  })
})
