import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const coaching = readFileSync('ios-native/Vamoverse/CoachingSettings.swift', 'utf8')
const calendar = readFileSync('ios-native/Vamoverse/CoachCalendar.swift', 'utf8')
const lessons = readFileSync('ios-native/Vamoverse/LessonsScreen.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')
const layout = readFileSync('ios-native/VamoKit/Sources/VamoKit/MeLayout.swift', 'utf8')
const links = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')

describe('Settings → Coaching (coach only)', () => {
  it('carries a Coaching section between Account and General with the three mock rows', () => {
    expect(layout).toContain('public let coaching: [SettingsEntry]')
    expect(layout).toContain('entry("homeCourts", id: "settings.homeCourts", title: "Home courts")')
    expect(layout).toContain('entry("coachGap", id: "settings.coachGap", title: "Time between lessons")')
    expect(layout).toContain('entry("cancelRules", id: "settings.cancelRules", title: "Cancellation rules")')
    expect(me).toContain('EPCardHeading(title: "Coaching")')
    expect(me.indexOf('EPCardHeading(title: "Coaching")')).toBeGreaterThan(me.indexOf('EPCardHeading(title: "Account"'))
    expect(me.indexOf('EPCardHeading(title: "Coaching")')).toBeLessThan(me.indexOf('EPCardHeading(title: "General")'))
  })

  it('routes the Coaching rows to native screens, cancel rules reusing the existing screen', () => {
    expect(links).toContain('case coachingCourts')
    expect(links).toContain('case coachingGap')
    expect(links).toContain('case renameCourt(id: String)')
    expect(links).toContain('case "coachingCourts": return .coachingCourts')
    expect(links).toContain('case "coachingGap": return .coachingGap')
    expect(links).toContain('case "renameCourt": return params["id"].map { .renameCourt(id: $0) }')
    expect(navigator).toContain('case .coachingCourts: if account.isProvider { CoachingCourtsScreen() }')
    expect(navigator).toContain('case .coachingGap: if account.isProvider { CoachingGapScreen() }')
    expect(navigator).toContain('case .cancelRules: CoachingCancelScreen()')
    expect(navigator).toContain('case .renameCourt(let id): if account.isProvider { RenameCourtScreen(courtId: id) }')
  })

  it('matches frame 156: cancel option cards at 44 pitch with full-width hairlines', () => {
    expect(coaching).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
    expect(coaching).toContain('Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)')
    expect(coaching).toContain('RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous)')
  })

  it('manages home courts with the mock frames: note, move up/down, rename, remove, add', () => {
    expect(coaching).toContain('These show first when you create a lesson or make time available.')
    expect(coaching).toContain('.courtsReorder, CourtsReorderInput(courtIds: ids)')
    expect(coaching).toContain('.courtsDelete, CourtIdInput(courtId: court.id)')
    expect(coaching).toContain('Court removed.')
    expect(coaching).toContain('NavigationLink(value: AppLink.renameCourt(id: court.id))')
    expect(navigator).toContain('RenameCourtScreen(courtId: id)')
    expect(coaching).toContain('Court renamed.')
    expect(coaching).toContain('static let renameTitle = "Rename court"')
    expect(coaching).toContain('Enter a court name.')
  })

  it('keeps Time between lessons on availability.setGap with 0/15/30 and the mock note', () => {
    expect(coaching).toContain('Time you keep free between back-to-back lessons.')
    expect(coaching).toContain('.availabilitySetGap, AvailabilitySetGapInput(gapMinutes:')
    expect(coaching).toContain('GapSnapshot.choices')
    expect(coaching).toContain('ForEach(Array(GapSnapshot.choices.enumerated())')
  })

  it('runs the gap option hairlines edge to edge like the cancel cards (frame 155)', () => {
    const start = coaching.indexOf('ForEach(Array(GapSnapshot.choices.enumerated())')
    const block = coaching.slice(start, start + 400)
    expect(block).toContain('Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)')
    expect(block).not.toContain('padding(.leading, 16)')
  })

  it('leaves disabled move pills unfilled with gray text (frame 154)', () => {
    expect(coaching).toContain('.background(EP.white, in: Capsule())')
    expect(coaching).not.toContain('EP.hairline : EP.white, in: Capsule()')
    expect(coaching).toContain('.foregroundStyle(index == 0 ? SagePaint.secondaryText : EP.ink)')
  })

  it('retires the Calendar ⋯ menu and drops Cancellation rules from the Lessons price sheet', () => {
    expect(calendar).not.toContain('CoachCalendarMoreMenu().fixedSize()')
    expect(calendar).not.toContain('openCourts() } label')
    expect(calendar).not.toContain('openGap() } label')
    expect(lessons).not.toContain('price.window')
    expect(lessons).not.toContain('Free to cancel until')
    expect(lessons).not.toContain('cancelWindowHours')
    expect(lessons).toContain('"price.save"')
  })

  it('wires the reorder command and the court sort order through VamoKit', () => {
    expect(commands).toContain('public struct CourtsReorderInput: Encodable, Sendable, Equatable')
    expect(commands).toContain('.init("courts.reorder")')
  })
})
