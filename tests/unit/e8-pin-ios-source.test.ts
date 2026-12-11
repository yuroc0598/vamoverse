import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// E8/E11 follow-ups (c7 evidence + BE1): booking rows remind via money.remind;
// cancelled AND late_cancelled rows stay out of list, counts and suggestions.
const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('booking remind + cancelled filter (E8/E11)', () => {
  it('booking rows without a registration remind via money.remind', () => {
    expect(shell).toContain('.moneyRemind, RemindInput(bookingId: entry.bookingId)');
    expect(shell).not.toContain('Reminder arrives with the BE1 endpoint');
  });
  it('cancelled and late_cancelled rows stay out everywhere', () => {
    expect(shell).toContain('ForEach(visibleRoster)');
    expect(shell).toContain('$0.status != "cancelled" && $0.status != "late_cancelled"');
    expect(shell).toContain('Set(visibleRoster.compactMap(\\.playerId))');
  });
});
