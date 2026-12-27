import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// E3 camp day page (mock E3): route, 2x2 buttons, per-day Plan, Parent lines, read-only Plan.
const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');
const agenda = readFileSync(new URL('../../ios-native/Vamoverse/CalendarAgendaViews.swift', import.meta.url), 'utf8');
const manage = readFileSync(new URL('../../ios-native/Vamoverse/EventScreens.swift', import.meta.url), 'utf8');

describe('family booking page shows the occurrence plan read-only', () => {
  it('loads top-level focus from bookings.get with sessions.view fallback and renders non-editable chips', () => {
    const booking = readFileSync(new URL('../../ios-native/Vamoverse/BookingScreen.swift', import.meta.url), 'utf8');
    expect(booking).toContain('if let focus = detail.focus')
    expect(booking).toContain('try? await session.api.run(.getSession, SessionIdInput(sessionId: detail.session.id))')
    expect(booking).toContain('EventPlanChips(focus: SessionFocus(skills: focus.skills, text: focus.text, canEdit: false)')
    expect(booking).toContain('.accessibilityIdentifier("booking.plan")')
  });
});
describe('E3 camp day page', () => {
  it('routes camp-day rows to the event-details page when the capability is on', () => {
    expect(agenda).toContain('effectiveRoute');
    expect(agenda).toContain('if let route = item.link.agendaDayRoute() {');
    expect(agenda).toContain('if session.account?.isProvider == true, capabilities.enabled(.eventDetails), item.link.eventId != nil {');
    expect(manage).toMatch(/capabilities\.enabled\(.eventDetails\) \? AppLink\.manageSession\(id: day\.id\)/);
  });
  it('renders the 2x2 button grid with red cancels', () => {
    expect(screen).toContain('eventDetails.campDetails');
    expect(screen).toContain('eventDetails.cancelDay');
    expect(screen).toMatch(/Text\("Cancel day"\)[\s\S]{0,200}role: \.destructive/);
  });
  it('renders one Plan row per camp day with day-scoped posts', () => {
    expect(screen).toContain('eventPlanSection');
    expect(screen).toContain('postDayPlan');
    expect(screen).toContain('eventDetails.planDay.');
  });
  it('shows Parent lines under junior names', () => {
    expect(screen).toContain('Parent \\(contact)');
  });
  it('renders Plan read-only when not editable and hides it when empty', () => {
    expect(screen).toContain('sessionPlanSection');
    expect(screen).toMatch(/skills\.isEmpty && \(note\?\.isEmpty \?\? true\)/);
  });
  it('passes the session id (never the day id) to the roster call', () => {
    expect(screen).toContain('let rosterSessionId = view.id');
    expect(screen).toContain('getRoster, SessionIdInput(sessionId: rosterSessionId)');
    expect(screen).not.toMatch(/getRoster, SessionIdInput\(sessionId: sessionId\)/);
  });
});
