import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// E11 follow-up (c7 evidence): cancelled bookings vanish from the roster,
// local counts and invite suggestions.
const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('cancelled rows stay out of the roster (E11)', () => {
  it('list renders the visible roster only', () => {
    expect(shell).toContain('ForEach(visibleRoster)');
    expect(shell).toContain('status != "cancelled"');
  });
  it('local taken math excludes cancelled', () => {
    expect(shell).toContain('$0.status != "cancelled"');
  });
  it('removed players become suggestible again', () => {
    expect(shell).toContain('Set(visibleRoster.compactMap(\\.playerId))');
  });
});
