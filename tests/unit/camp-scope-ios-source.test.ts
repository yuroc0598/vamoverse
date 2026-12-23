import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Camp invite scope fix: optionId must never be null (server zod rejects) —
// resolve via view.optionId, else the session day → event day → option chain.
const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('invite pills carry an explicit hit shape (E16 dead-tap hardening)', () => {
  it('both Invite buttons declare a rectangular content shape', () => {
    const search = readFileSync(new URL('../../ios-native/Vamoverse/EventInviteSearch.swift', import.meta.url), 'utf8');
    expect(search.match(/\.contentShape\(Rectangle\(\)\)/g) ?? []).toHaveLength(5)
  });
});
describe('invite buttons are unwrapped tappable siblings (dead-tap guard)', () => {
  it('no Button or gesture wraps the Invite buttons in the search rows', () => {
    const search = readFileSync(new URL('../../ios-native/Vamoverse/EventInviteSearch.swift', import.meta.url), 'utf8');
    expect(search).not.toContain('NavigationLink');
    const prod = search.replace(/#if VAMO_DIAG[\s\S]*?#endif/g, '');
    expect(prod).not.toMatch(/onTapGesture|simultaneousGesture|highPriorityGesture/);
    expect(search).toContain("Button(\"Invite\") { Task { await onInvite(client) } }");
    expect(search).toContain("Button(\"Invite\") { Task { await onInvitePhone(");
  });
});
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
