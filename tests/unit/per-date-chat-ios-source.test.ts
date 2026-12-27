import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const list = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')
const providerCommands = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')
const details = readFileSync('ios-native/Vamoverse/EventDetailsScreen.swift', 'utf8')
const move = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')
const routes = readFileSync('src/lib/app-routes.ts', 'utf8')
const links = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')
const seriesScreen = readFileSync('ios-native/Vamoverse/SeriesScreen.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const grid = readFileSync('ios-native/Vamoverse/CalendarDayGrid.swift', 'utf8')

describe('per-date chat list rows (78-2 F1)', () => {
  it('threads carry the server session linkage, nil on old payloads', () => {
    expect(models).toContain('public let sessionId: String?')
    expect(models).toContain('sessionId: try c.decodeIfPresent(String.self, forKey: .sessionId)')
    expect(list).toContain('eventDates: eventDates, needsAction: needsAction, sessionId: sessionId, offeringId: offeringId,')
  })

  it('per-date rows wrap the unified title so the date + time never truncate (Leg9)', () => {
    expect(inbox).toContain('Text(seriesChild ? ChatList.childRowTitle(title: thread.title, startsAt: thread.sessionStartsAt, endsAt: thread.sessionEndsAt, timeZone: thread.sessionTimezone) : thread.title).chatRowTitleFont().chatNameWeight(unread: thread.unread).epText(seriesChild && thread.past ? .secondary : .primary).lineLimit(2)')
    expect(inbox).toContain('threadRow($0, pins: pins, seriesChild: true)')
    expect(inbox).toContain('threadLink(thread, showsEventDates: showsEventDates, seriesChild: seriesChild)')
    expect(inbox).not.toContain('.lineLimit(thread.sessionId == nil ? 2 : 1)')
  })

  it('threads carry optional session times (old payloads omit them)', () => {
    expect(models).toContain('public let sessionStartsAt: Date?')
    expect(models).toContain('public let sessionEndsAt: Date?')
    expect(models).toContain('public let sessionTimezone: String?')
    expect(list).toContain('sessionStartsAt: sessionStartsAt, sessionEndsAt: sessionEndsAt, sessionTimezone: sessionTimezone')
  })

  it('day entries take the 91/9 type mix fill (mock VVTYPE)', () => {
    expect(coach).toContain('static func typeFillMixed(_ kind: String) -> Color?')
    expect(grid).toContain('KindStyle.typeFillMixed($0)')
    expect(grid).toContain('.background((isAvailable || openPrivate) ? EP.white : fill, in: shape)')
  })

  it('chat Details opens that date page, not the next occurrence', () => {
    const own = inbox.indexOf('var sid = thread.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines)')
    const next = inbox.indexOf('sid = thread.nextOccurrenceSessionId?.trimmingCharacters(in: .whitespacesAndNewlines)')
    expect(own).toBeGreaterThan(0)
    expect(next).toBeGreaterThan(own)
    expect(inbox.slice(own, next)).toContain('if sid == nil || sid?.isEmpty == true {')
    expect(inbox).toContain('let perDate = match?.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !perDate.isEmpty { sid = perDate }')
  })

  it('lesson date pages resolve the chat by session', () => {
    expect(commands).toContain('public let sessionId: String?')
    expect(details).toContain('StartThreadInput(sessionId: rosterSessionId)')
    expect(details).toContain('StartThreadInput(sessionId: data.rosterSessionId)')
  })

  it('series date pages show Group chat + Series details on the player route', () => {
    expect(details).toContain('private var seriesSession: Bool { data.view.eventId == nil && data.view.oneTime != true }')
    expect(details).toContain('Text(seriesSession ? "Group chat" : "Message group")')
    expect(details).toContain('Text("Series details ›")')
    expect(details).toContain('.accessibilityIdentifier("eventDetails.seriesDetails")')
    expect(details).toContain('navigator.open(.series(id: data.view.offeringId), isProvider: true)')
  })

  it('player series route is registered on web and native', () => {
    expect(routes).toContain("native('/series/:id', 'series', { public: true })")
    expect(links).toContain('case series(id: String)')
    expect(links).toContain('case "series": return params["id"].map { .series(id: $0) }')
    expect(links).toContain('case .series(let id): "/series/\\(id)"')
    expect(navigator).toContain('case .series(let id): SeriesScreen(offeringId: id)')
  })

  it('series screen renders header, upcoming dates with mine, and the signed-out note', () => {
    expect(seriesScreen).toContain('try await session.api.run(.getSeries, SeriesViewInput(offeringId: offeringId))')
    expect(seriesScreen).toContain('.accessibilityIdentifier("series.coach")')
    expect(seriesScreen).toContain('.accessibilityIdentifier("series.session.\\(item.id)")')
    expect(seriesScreen).toContain('.accessibilityIdentifier("series.signedOutNote")')
    expect(seriesScreen).toContain('navigator.open(.session(id: item.id), isProvider: false)')
  })

  it('move scope is an inline one-or-following choice, the wish carries the session and the scope', () => {
    expect(providerCommands).toContain('public var fromSessionId: String?')
    expect(move).toContain('Picker("Scope", selection: $scope)')
    expect(move).toContain('.accessibilityIdentifier("coachMove.scope")')
    expect(move).toContain('return MoveWish(sessionId: sessionId, dayId: dayId, scope: scope,')
    expect(move).toContain('Text(MoveCoachCopy.allFromThenOn).tag("from_then_on")')
    expect(move).not.toContain('CoachMoveScopeSheet(')
    expect(move).not.toContain('.borderedProminent')
  })

  it('series collapse: per-date chats group by offering, date-named delete, mute keeps server delete', () => {
    expect(models).toContain('public let offeringId: String?')
    expect(models).toContain('offeringId: try c.decodeIfPresent(String.self, forKey: .offeringId)')
    expect(list).toContain('public struct ChatSeriesGroup')
    expect(list).toContain('public static func chatThreadRows(_ threads: [MessageThread]) -> [ChatThreadRow]')
    expect(list).toContain('if isPerDate(thread) { return "Delete \\(dateLabel(thread.title))?" }')
    expect(list).toContain('public static func dateLabel(_ title: String) -> String')
    expect(list).toContain('$0.swipeLeft == "delete" ? "delete"')
    expect(inbox).toContain('ChatList.chatThreadRows(sections.threads)')
    expect(inbox).toContain('private func seriesRow(_ group: ChatSeriesGroup, expanded: Bool) -> some View')
    expect(inbox).toContain('@State private var expandedSeries = Set<String>()')
    expect(inbox).toContain('accessibilityIdentifier("chat.series.\\(group.offeringId)")')
  })
})
