import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const shell = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
const nav = readFileSync(new URL('../../ios-native/Vamoverse/Navigator.swift', import.meta.url), 'utf8');

describe('event details shell (E1-E7, E17-E18)', () => {
  it('sections in mock order with pins', () => {
    for (const id of ['eventDetails.title', 'eventDetails.subtitle', 'eventDetails.edit', 'eventDetails.spots', 'eventDetails.message', 'eventDetails.cancel']) {
      expect(shell).toContain(`"${id}"`);
    }
  });
  it('Edit sits in content under the header, not in the toolbar (235)', () => {
    expect(shell).toContain('private var showEdit: Bool { !isCancelled && (data.view.eventId != nil || !dayStarted) }')
    expect(shell).toContain('if showEdit {')
    expect(shell).toContain('Button("Edit") {')
    expect(shell).toContain('editLink = .editEvent(id: eventId)')
    expect(shell).toContain('EditSessionForm(session: data.view, roster: data.roster, reload: reload)')
    expect(shell).not.toContain('.topBarTrailing')
  });
  it('single invite search lives in Players (E3)', () => {
    expect(shell).toContain('playerSearch');
    expect(shell).not.toContain('searchSection');
  });
  it('name tap opens the student page with the roster player id', () => {
    expect(shell).toContain('navigator.open(.student(id: pid)');
    expect(shell).not.toContain('.player(userId: pid)');
  });
  it('player rows carry status + menu + name tap', () => {
    for (const id of ['eventPlayer.row', 'eventPlayer.status', 'eventPlayer.menu', 'eventPlayer.name']) {
      expect(shell).toContain(`"${id}"`);
    }
  });
  it('rosters by the resolved session id and prices from options when zero', () => {
    expect(shell).toContain('let rosterSessionId = view.id.isEmpty ? sessionId : view.id')
    expect(shell).toContain('.getRoster, SessionIdInput(sessionId: rosterSessionId)')
    const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
    expect(kit).toContain('public let priceFromCents: Int?')
    expect(shell).toContain('price = view.priceFromCents ?? view.priceCents')
    expect(shell).toContain('price = detail.priceFromCents ?? detail.event.priceFromCents ?? detail.options.map(\\.currentPriceCents).min() ?? 0')
    expect(shell).toContain('if data.priceCents > 0, data.view.kind == "private" {')
    expect(shell).toContain('factRow("Price", VamoFormat.money(data.priceCents))')
  });

  it('falls back to event registrations when the session roster is empty', () => {
    expect(shell).toContain('let roster = sessionRows.isEmpty && view.eventId != nil ? regRows.map(RosterEntry.init(eventRegistration:)) : sessionRows')
    const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', import.meta.url), 'utf8');
    expect(kit).toContain('public init(eventRegistration row: RegistrationRow)')
    expect(kit).toContain('self.contactName = row.junior ? row.bookerName : nil')
  });
  it('spots math excludes invited and waitlisted', () => {
    expect(shell).toContain('status != "invited" && $0.status != "waitlisted"');
  });
  it('spots copy matches the mock', () => {
    expect(shell).toContain('spots taken"');
    expect(shell).not.toContain('coachSeatsLabel');
    expect(shell).toContain('getRosterSummary');
  });
  it('invites resolve the option from the day when the view lacks one', () => {
    expect(shell).toContain('private func campScope() async')
    expect(shell).toContain('optionIdForSessionDay(eventId: eventId)')
    expect(shell).toContain('detail.options.first(where: { $0.dayIds.contains(day.id) })')
    expect(shell).toContain('guard let scope = await campScope() else')
    expect(shell).toContain('.inviteToEvent,')
    expect(shell).toContain('EventInviteToOptionInput(eventId: scope.eventId, optionId: scope.optionId, playerId: client.playerId)')
    expect(shell).toContain('"Invite sent to \\(EventPlayerStatus.firstName(payer))."')
    const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EventDetailsCommands.swift', import.meta.url), 'utf8');
    expect(kit).toContain('public init(eventId: String, optionId: String, phone: String')
    expect(shell).toContain('EventInviteByPhoneInput(eventId: scope.eventId, optionId: scope.optionId, phone: phone)')
    expect(shell).toContain('"Invite texted."')
  });

  it('mark-paid and remove ride the events commands', () => {
    expect(shell).toContain('markRegistrationPaid');
    expect(shell).toContain('removeRegistration');
  });
  it('plan and announcements render from the group thread', () => {
    expect(shell).toContain('EventPlanChips(focus:');
    expect(shell).toContain('setSessionSkills');
    expect(shell).toContain('"eventDetails.announcement"');
    expect(shell).toContain('getThreadDetails');
  });
  it('route gate is runtime capability with fail-closed 6.5 routing', () => {
    expect(nav).toContain('capabilities.enabled(.eventDetails)');
    expect(nav).toContain('EventDetailsScreen(sessionId: id)');
    expect(nav).toContain('ManageSessionScreen(sessionId: id)');
    expect(nav).not.toContain('#if VAMO_EVENT_DETAILS');
  });
  it('camp actions and announce ride the shell', () => {
    expect(shell).toContain('eventDetails.campDetails');
    expect(shell).toContain('EventAnnounceSheet(threadId:');
    expect(shell).toContain('"eventDetails.announce"');
    expect(shell).toContain('threadId');
  });
});
