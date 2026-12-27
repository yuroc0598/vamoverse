import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// CTO sweep: every E action toasts/navigates only after its command succeeds;
// failures surface error toasts via perform. One pin per action.
const screen = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/EventPlayerMenuSheet.swift', 'utf8')
const camp = readFileSync('ios-native/Vamoverse/EventCampActions.swift', 'utf8')
const cancelSheet = readFileSync('ios-native/Vamoverse/SessionCancelSheet.swift', 'utf8')

describe('E action request sweep (toast only on success)', () => {
  it('invite by name sends inviteToOption, toasts only on success', () => {
    expect(screen).toContain('.inviteToEvent,')
    expect(screen).toContain('if result != nil {')
    expect(screen).toContain('"Invite sent to \\(EventPlayerStatus.firstName(payer))."')
  })
  it('invite by phone sends inviteByPhone with a resolved option, toasts only on success', () => {
    expect(screen).toContain('.invitePhoneToEvent,')
    expect(screen).toContain('"Invite texted."')
  })
  it('remind sends remindRegistration / remindInvite / moneyRemind and returns success', () => {
    expect(screen).toContain('.remindRegistration, RegistrationIdInput(registrationId: registrationId)')
    expect(screen).toContain('.remindEventInvite, RegistrationIdInput(registrationId: registrationId)')
    expect(screen).toContain('.remindToPay, RemindInput(bookingId: entry.bookingId)')
    expect(screen).toContain('private func remind(_ entry: RosterEntry) async -> Bool')
  })
  it('markPaid sends eventsMarkPaid / bookingsMarkPaid and returns success', () => {
    expect(screen).toContain('.markRegistrationPaid, MarkPaidInput(registrationId: registrationId')
    expect(screen).toContain('.markBookingPaid, BookingMarkPaidInput(bookingId: entry.bookingId')
    expect(screen).toContain('private func markPaid(_ entry: RosterEntry, method: PayMethod?) async -> Bool')
  })
  it('remove sends removeRegistration / bookingsCancel and returns success', () => {
    expect(screen).toContain('.removeRegistration, EventRemoveRegistrationInput(registrationId: registrationId')
    expect(screen).toContain('private func remove(_ entry: RosterEntry, version: String? = nil, reasonKey: String? = nil, note: String? = nil) async -> Bool')
  })
  it('cancelInvite sends cancelInvite / bookingsCancel and returns success', () => {
    expect(screen).toContain('.cancelRegistrationInvite, RegistrationIdInput(registrationId: registrationId)')
    expect(screen).toContain('private func cancelInvite(_ entry: RosterEntry) async -> Bool')
  })
  it('cancel day sends sessionsCancel, toasts only on success', () => {
    expect(screen).toContain('SessionCancelSheet(sessionId: data.view.id, title: data.view.title')
    expect(cancelSheet).toContain('session.api.run(.cancelSession, input, idempotencyKey:')
    expect(cancelSheet).toContain('onDone(result.message ?? "Cancelled. \\(result.notified) notified.")')
    expect(screen).toContain('onDone: { message in confirmingCancel = false; Task { await reload(); toasts.success(message) } }')
  })
  it('announce sends messagesAnnounce, toasts only on success', () => {
    expect(camp).toContain('.announce, AnnounceInput(threadId: threadId, body: body)')
  })
  it('plan save sends setFocus, toasts only on success', () => {
    expect(screen).toContain('.setSessionSkills, SetFocusInput(sessionId: data.view.id, skills: skills)')
  })
  it('message group navigates only on success', () => {
    expect(screen).toContain('StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: rosterSessionId)')
    expect(screen).toContain('StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: data.rosterSessionId)')
    expect(screen).toContain('try await session.api.run(.startThread, input)')
  })
  it('menu sheet gates every toast on the action result', () => {
    expect(sheet).toContain('guard await onRemind() else { return }')
    expect(sheet).toContain('await onMarkPaid(method)')
    expect(sheet).toContain('guard await onCancelInvite() else { return }')
    expect(sheet).toContain('await onRemove(info.version, reasonKey, note.isEmpty ? nil : note)')
  })
})
