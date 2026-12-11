import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Compose-4 contract: EventDetailsCommands covers the full events.* set.
// events.markPaid stays def'd in ProviderCommands (eventsMarkPaid/MarkPaidInput) — not duplicated here.
const cmds = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EventDetailsCommands.swift', import.meta.url), 'utf8');

describe('event details compose-4 command coverage (E8–E16)', () => {
  it('remind/cancel/invite defs present', () => {
    for (const name of ['events.remindRegistration', 'events.remindInvite', 'events.cancelInvite', 'events.inviteToOption', 'events.inviteByPhone']) {
      expect(cmds).toContain(`.init("${name}")`);
    }
  });
  it('removeRegistration takes registrationId + required refund', () => {
    expect(cmds).toContain('.init("events.removeRegistration")');
    expect(cmds).toContain('public let registrationId: String');
    expect(cmds).toContain('public let refund: String');
    expect(cmds).toContain('refundedCents');
  });
  it('rosterSummary takes eventId + optional optionId, exact result keys', () => {
    expect(cmds).toContain('.init("events.rosterSummary")');
    expect(cmds).toContain('public let optionId: String?');
    for (const key of ['taken: Int', 'invited: Int', 'waitlist: Int', 'capacity: Int?']) {
      expect(cmds).toContain(`public let ${key}`);
    }
  });
});
