import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins for the coach day-plan flow (6.5): chips + optional note on the
// camp day, post command, camp_day_plan thread rendering, family read-only.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')

describe('coach day-plan flow (build #10)', () => {
  it('day screen has coach chips, a 120-max note, and family read-only', () => {
    const screen = app('EventDayScreen.swift')
    expect(screen).toContain('dayplan.skill.')
    expect(screen).toContain('noteMax = 120')
    expect(screen).toContain('textMax = 160')
    expect(screen).toContain('dayplan.note')
    expect(screen).toContain('Saved. Families see it on this day.')
    expect(screen).toContain('eventday.plan')
    expect(screen).toContain('page.viewer.isHost')
  })
  it('posts the structured plan through events.postDayPlan', () => {
    const cmds = kit('ProviderCommands.swift')
    expect(cmds).toContain('PostDayPlanInput')
    expect(cmds).toContain('eventsPostDayPlan')
    expect(cmds).toContain('"events.postDayPlan"')
    expect(app('EventDayScreen.swift')).toContain('.eventsPostDayPlan')
  })
  it('day payload carries plan, skills, and note', () => {
    const events = kit('Events.swift')
    expect(events).toContain('public let plan: String?')
    expect(events).toContain('public let planSkills: [String]?')
    expect(events).toContain('public let planNote: String?')
  })
  it('camp_day_plan renders with a Day-plan link to the day', () => {
    const rows = kit('ChatRows.swift')
    expect(rows).toContain('dayPlanKind = "camp_day_plan"')
    expect(rows).toContain('dayPlanLabel = "Day plan"')
    expect(rows).toContain('dayPlanLink')
    expect(rows).toContain('.eventDay(eventId: parts[1], dayId: parts[3])')
    const link = kit('AppLink.swift')
    expect(link).toContain('case eventDay(eventId: String, dayId: String)')
    expect(app('Navigator.swift')).toContain('EventDayScreen(eventId: eventId, dayId: dayId)')
  })
  it('event day cues route by audience: coach to attendance, family to the event page', () => {
    const rows = kit('ChatRows.swift')
    expect(rows).toContain('public static func eventLink(path: String, coachSide: Bool = true) -> AppLink?')
    expect(rows).toContain('if coachSide { return .eventAttendance(eventId: parts[1], dayId: parts[3]) }')
    expect(rows).toContain('return .event(id: parts[1], option: nil, partner: nil)')
    expect(rows).toContain('return eventLink(path: path, coachSide: coachSide)')
  })
  it('event page day rows open the day and show the plan', () => {
    const screens = app('EventScreens.swift')
    expect(screens).toContain('AppLink.eventDay(eventId: e.id, dayId: day.id)')
    expect(screens).toContain('event.day.plan')
  })
})
