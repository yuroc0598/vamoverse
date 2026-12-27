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
const gap = readFileSync('ios-native/VamoKit/Sources/VamoKit/AvailabilityGap.swift', 'utf8')

describe('Settings → Coaching (coach only)', () => {
  it('carries a Coaching card between Account and General with the three mock rows', () => {
    expect(layout).toContain('public let coaching: [SettingsEntry]')
    expect(layout).toContain('entry("homeCourts", id: "settings.homeCourts", title: "Home courts")')
    expect(layout).toContain('entry("coachGap", id: "settings.coachGap", title: "Time between lessons")')
    expect(layout).toContain('entry("cancelRules", id: "settings.cancelRules", title: "Cancellation rules")')
    expect(me).toContain('WhiteCard(rows: coachingRows)')
    expect(me.indexOf('WhiteCard(rows: coachingRows)')).toBeGreaterThan(me.indexOf('WhiteCard(rows: accountRows)'))
    expect(me.indexOf('WhiteCard(rows: coachingRows)')).toBeLessThan(me.indexOf('WhiteCard(rows: generalRows)'))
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

  it('matches the T1 cancel cards: white cards, full-width hairlines, no-show and the example', () => {
    expect(coaching).toContain('WhiteCard(rows:')
    expect(coaching).toContain('dividerLeading: 0')
    expect(coaching).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
    expect(coaching).toContain('cancelLabel("No-show")')
    expect(coaching).toContain('identifier: "coaching.cancel.noshow"')
    expect(coaching).toContain('input.noShowFeePct = newValue')
    expect(coaching).toContain('"coaching.cancel.example"')
    expect(coaching).toContain('After that the player pays')
    expect(coaching).toContain('Until when cancelling is free, and what a late one costs.')
  })

  it('manages home courts with the mock frames: note, move up/down, rename, remove, add', () => {
    expect(coaching).toContain('The top court is picked first for new lessons and open times. Tap a name to rename it.')
    expect(coaching).toContain('.orderCourts, CourtsReorderInput(courtIds: ids)')
    expect(coaching).toContain('.removeCourt, CourtIdInput(courtId: court.id)')
    expect(coaching).toContain('Court removed.')
    expect(coaching).toContain('navigator.open(.renameCourt(id: court.id)')
    expect(navigator).toContain('RenameCourtScreen(courtId: id)')
    expect(coaching).toContain('Court renamed.')
    expect(coaching).toContain('static let renameTitle = "Rename court"')
    expect(coaching).toContain('Enter a court name.')
  })

  it('keeps Time between lessons on availability.setGap with hour and minute wheels', () => {
    expect(coaching).toContain('.setLessonGap, AvailabilitySetGapInput(gapMinutes:')
    expect(gap).toContain('public static func allows(_ gap: Int) -> Bool { gap >= 0 && gap <= 175 && gap % 5 == 0 }')
    expect(gap).toContain('GapSnapshot.allows(choice)')
    expect(gap).toContain('gap <= 175')
    expect(coaching).toContain('Picker("Hours", selection: $hours)')
    expect(coaching).toContain('Picker("Minutes", selection: $minutes)')
    expect(coaching).toContain('ForEach(0...2, id: \\.self)')
    expect(coaching).toContain('stride(from: 0, through: 55, by: 5)')
    expect(coaching).toContain('"coaching.gap.hours"')
    expect(coaching).toContain('"coaching.gap.minutes"')
    expect(coaching).toContain('"coaching.gap.example"')
    expect(coaching).toContain('can follow each other without a break.')
    expect(coaching).toContain('static let gapSessionsTitle = "Time between sessions"')
  })

  it('shows the gap value big and saves the wheels by itself without a notice', () => {
    expect(coaching).toContain('"coaching.gap.value"')
    expect(coaching).toContain('scheduleSave()')
    expect(coaching).toContain('.milliseconds(600)')
    expect(coaching).toContain('machine.begin(total, current: live())')
    const content = coaching.slice(coaching.indexOf('private struct CoachingGapContent: View {'), coaching.indexOf('struct CoachingCancelScreen: View {'))
    expect(content).not.toContain('toasts.success(')
  })

  it('moves courts with 44pt arrow buttons, pale at the ends, plus drag and First choice', () => {
    expect(coaching).toContain('Image(systemName: "chevron.up")')
    expect(coaching).toContain('Image(systemName: "chevron.down")')
    expect(coaching).toContain('.frame(width: 44, height: 44)')
    expect(coaching).toContain('.foregroundStyle(index == 0 ? EP.hairline : EP.ink)')
    expect(coaching).toContain('DragGesture(minimumDistance: 8)')
    expect(coaching).toContain('First choice')
    expect(coaching).toContain('removeMessage: CoachingChrome.removeMessage')
    expect(coaching).toContain('It’s gone from your profile. You can add it again later.')
    expect(coaching).not.toContain('Button("Up")')
    expect(coaching).not.toContain('Button("Down")')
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
    expect(commands).toContain('.init(.orderCourts)')
  })
})
