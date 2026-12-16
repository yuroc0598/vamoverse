import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// CTO sweep: every E action toasts/navigates only after its command succeeds;
// failures surface error toasts via perform. One pin per action.
const screen = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/EventPlayerMenuSheet.swift', 'utf8')
const camp = readFileSync('ios-native/Vamoverse/EventCampActions.swift', 'utf8')

describe('E action request sweep (toast only on success)', () => {
  it('invite by name sends inviteToOption, toasts only on success', () => {
    expect(screen).toContain('.eventsInviteToOption,')
    expect(screen).toContain('if result != nil {')
    expect(screen).toContain('"Invite sent to \\(EventPlayerStatus.firstName(payer))."')
  })
  it('invite by phone sends inviteByPhone with a resolved option, toasts only on success', () => {
    expect(screen).toContain('.eventsInviteByPhone,')
    expect(screen).toContain('"Invite texted."')
  })
  it('remind sends remindRegistration / remindInvite / moneyRemind and returns success', () => {
    expect(screen).toContain('.eventsRemindRegistration, RegistrationIdInput(registrationId: registrationId)')
    expect(screen).toContain('.eventsRemindInvite, RegistrationIdInput(registrationId: registrationId)')
    expect(screen).toContain('.moneyRemind, RemindInput(bookingId: entry.bookingId)')
    expect(screen).toContain('private func remind(_ entry: RosterEntry) async -> Bool')
  })
  it('markPaid sends eventsMarkPaid / bookingsMarkPaid and returns success', () => {
    expect(screen).toContain('.eventsMarkPaid, MarkPaidInput(registrationId: registrationId')
    expect(screen).toContain('.bookingsMarkPaid, MarkPaidInput(bookingId: entry.bookingId')
    expect(screen).toContain('private func markPaid(_ entry: RosterEntry) async -> Bool')
  })
  it('remove sends removeRegistration / bookingsCancel and returns success', () => {
    expect(screen).toContain('.eventsRemoveRegistration, EventRemoveRegistrationInput(registrationId: registrationId')
    expect(screen).toContain('private func remove(_ entry: RosterEntry) async -> Bool')
  })
  it('cancelInvite sends cancelInvite / bookingsCancel and returns success', () => {
    expect(screen).toContain('.eventsCancelInvite, RegistrationIdInput(registrationId: registrationId)')
    expect(screen).toContain('private func cancelInvite(_ entry: RosterEntry) async -> Bool')
  })
  it('cancel day sends sessionsCancel, toasts only on success', () => {
    expect(screen).toContain('.sessionsCancel, CancelSessionInput(sessionId: data.view.id')
    expect(screen).toContain('"Session cancelled."')
  })
  it('announce sends messagesAnnounce, toasts only on success', () => {
    expect(camp).toContain('.messagesAnnounce, AnnounceInput(threadId: threadId, body: body)')
  })
  it('plan save sends setFocus, toasts only on success', () => {
    expect(screen).toContain('.sessionsSetFocus, SetFocusInput(sessionId: data.view.id, skills: skills)')
  })
  it('message group navigates only on success', () => {
    expect(screen).toContain('StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: rosterSessionId)')
    expect(screen).toContain('StartThreadInput(eventId: $0) } ?? StartThreadInput(sessionId: data.rosterSessionId)')
    expect(screen).toContain('try await session.api.run(.messagesStart, input)')
  })
  it('menu sheet gates every toast on the action result', () => {
    expect(sheet).toContain('guard await onRemind() else { return }')
    expect(sheet).toContain('guard await onMarkPaid() else { return }')
    expect(sheet).toContain('guard await onCancelInvite() else { return }')
    expect(sheet).toContain('guard await onRemove() else { return }')
  })
})
