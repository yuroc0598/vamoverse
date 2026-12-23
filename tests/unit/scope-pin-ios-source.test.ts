import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Camp invite scope fix: optionId must never be null (server zod rejects) —
// resolve via view.optionId, else the session day → event day → option chain.
const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('camp invite option scope (E13/E16 400 fix)', () => {
  it('scope resolves view optionId, else the day chain', () => {
    expect(shell).toContain('private func campScope() async');
    expect(shell).toContain('optionIdForSessionDay(eventId: eventId)');
  });
  it('day chain matches session date to event day to option dayIds', () => {
    expect(shell).toContain('.getHostedEvent, EventIdInput(eventId: eventId)');
    expect(shell).toContain('dayIds.contains(day.id)');
  });
  it('both invite paths use the resolved scope (no nil optionId)', () => {
    expect(shell).toContain('guard let scope = await campScope() else');
    expect(shell).not.toContain('optionId: data.view.optionId');
  });
});
