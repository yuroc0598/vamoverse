import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// CTO fail-closed: off / fail / unset capabilities render the exact 6.5 view.
// One test per 6.6 entry point.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const inbox = app('InboxScreens.swift')
const nav = app('Navigator.swift')
const store = app('CapabilitiesStore.swift')
const caps = kit('Capabilities.swift')

describe('capability fail-closed (off/fail/unset render 6.5)', () => {
  it('exposes one central check both lines code against', () => {
    expect(caps).toContain('public enum AppFeature: Sendable')
    expect(store).toContain('func enabled(_ feature: AppFeature) -> Bool')
    expect(store).toContain('case .connector: return current.connector')
    expect(store).toContain('case .eventDetails: return eventDetails')
  });
  it('defaults all capabilities off and decodes missing keys as false', () => {
    expect(caps).toContain('public static let off = AppCapabilities(connector: false, eventDetails: false, privacy: false, reportV3: false)')
    expect(caps).toContain('?? false')
  })
  it('fails reads closed and overrides only on fixture builds', () => {
    expect(store).toContain('current = AppCapabilities.off')
    expect(store).toContain('#if VAMO_FIXTURE_CLOCK\n#if VAMO_EVENT_DETAILS')
  })
  it('chat Details routes the event page only with the capability, else GroupDetails', () => {
    expect(inbox).toContain('if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId')
    expect(inbox).toContain('GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle')
    expect(inbox).not.toContain('#if VAMO_EVENT_DETAILS')
  })
  it('manageSession route renders the 6.5 screen without the capability', () => {
    expect(nav).toContain('if capabilities.enabled(.eventDetails) {')
    expect(nav).toContain('ManageSessionScreen(sessionId: id)')
  })
  it('all manageSession callers route through Navigator (no direct new-screen entry)', () => {
    expect(inbox.match(/EventDetailsScreen\(sessionId:/g)).toHaveLength(1)
  })
  it('camp-day rows route the day id first (no camp ses_ exists), gated on the capability', () => {
    const agenda = app('CalendarAgendaViews.swift');
    expect(agenda).toContain('if let route = item.link.agendaDayRoute() {')
    expect(kit('CalendarAgenda.swift')).toContain('guard eventId != nil, let id = dayId ?? sessionId else { return nil }')
    expect(agenda).toContain('if session.account?.isProvider == true, capabilities.enabled(.eventDetails), item.link.eventId != nil {')
  });
  it('management routes stay on the old screens in both states (6.5 parity)', () => {
    expect(nav).toContain('case .eventDay(let eventId, let dayId): EventDayScreen(eventId: eventId, dayId: dayId)')
    expect(nav).toContain('case .eventAttendance(let eventId, let dayId): EventAttendanceScreen(eventId: eventId, dayId: dayId)')
    expect(nav).toContain('EventSignupsScreen(eventId: id)')
  });
  it('Camp details opens the old event screen (no gate needed)', () => {
    expect(nav).toContain('case .event(let id, let option, let partner, _): EventScreen(eventId: id, optionId: option, partnerCode: partner)')
  })
})
