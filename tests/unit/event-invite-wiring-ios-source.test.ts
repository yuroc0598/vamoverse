import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// E13–E16 wiring: camp-option invites call the event commands with the E copy;
// lesson invites (new one-time offerings) and booking-only reminds stay parked;
// cancels take the registration path when present, else bookings.cancel.
const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
const menu = readFileSync(new URL('../../ios-native/Vamoverse/EventPlayerMenuSheet.swift', import.meta.url), 'utf8');
const cmds = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EventDetailsCommands.swift', import.meta.url), 'utf8');

describe('event details invite wiring (E13–E16)', () => {
  it('camp name invite calls inviteToOption with the E13 toast + clears search', () => {
    expect(shell).toContain('.inviteToEvent');
    expect(shell).toContain('EventInviteToOptionInput(eventId: scope.eventId, optionId: scope.optionId, playerId: client.playerId)');
    expect(shell).toContain('let payer = client.junior ? client.contactName : client.playerName');
    expect(shell).toContain('Invite sent to \\(EventPlayerStatus.firstName(payer)).');
    expect(shell).toContain('query = ""');
  });
  it('phone invite calls inviteByPhone with the E16 toast + clears search', () => {
    expect(shell).toContain('.invitePhoneToEvent');
    expect(shell).toContain('Invite texted.');
    expect(cmds).toContain('.init(.invitePhoneToEvent)');
  });
  it('remind uses the registration command when the row carries one', () => {
    expect(shell).toContain('.remindEventInvite, RegistrationIdInput(registrationId: registrationId)');
    expect(menu).toContain('Reminder sent to \\(payerFirst).');
  });
  it('cancel takes registration path, else bookings.cancel (E15 copy stays client-side)', () => {
    expect(shell).toContain('.cancelRegistrationInvite, RegistrationIdInput(registrationId: registrationId)');
    expect(shell).toContain('.cancelBooking, CancelBookingInput(bookingId: entry.bookingId)');
    expect(menu).toContain('Cancel the invite to \\(first)?');
    expect(menu).toContain('Invite cancelled.');
  });
  it('mark paid calls bookingsMarkPaid with the entry booking id', () => {
    expect(shell).toContain('.markBookingPaid, BookingMarkPaidInput(bookingId: entry.bookingId, method: method ?? entry.markPaidMethod, seenCents: entry.seenCents, gotItCents: entry.gotItCents)');
  });
});
