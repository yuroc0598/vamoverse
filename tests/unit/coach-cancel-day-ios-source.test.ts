import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/CancelDayScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')

describe('coach cancel day (build #11, mock cancelDayDlg)', () => {
  it('titles Cancel everything on the short date with Cancel day / Back', () => {
    expect(screen).toContain('SessionCancelCopy.dayInput(preview)')
    expect(screen).toContain('Text(copy.confirm)')
    expect(screen).toContain('Button { dismiss() }')
    expect(screen).not.toContain('Cancel your lessons later on')
    expect(screen).not.toContain('Cancel ALL your lessons on')
  })

  it('sends the cancel with the picked reason, its key and the preview version', () => {
    expect(screen).toContain('MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey')
    expect(screen).toContain('CancelDayInput(date: date, reason: reason, reasonKey: reasonKey, note: clean.isEmpty ? nil : clean, version: shown.version)')
    expect(screen).toContain('.disabled(busy || empty)')
  })

  it('decodes the locked preview fields additively', () => {
    for (const s of [
      'public let dateShort: String?',
      'public let dayLessons: [Lesson]?',
      'public let told: Int?',
      'public let toldNames: [String]?',
      'public let cardCount: Int?',
      'public let directCount: Int?',
      'public let unpaidNames: [String]?',
    ]) expect(models).toContain(s)
  })

  it('pins the mock day strings', () => {
    const tests = readFileSync('ios-native/VamoKit/Tests/VamoKitTests/SessionCancelDayTests.swift', 'utf8')
    for (const s of [
      'Cancel everything on Mon, Dec 7?',
      'Private lesson at 5 PM and 3.5 Doubles Clinic at 6 PM. 8 players will be told. 6 paid by card get a full refund. 2 paid by Venmo or Zelle: You’ll need to send the refund yourself.',
    ]) expect(tests).toContain(s)
  })
})
