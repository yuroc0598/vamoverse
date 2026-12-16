import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const dialog = readFileSync('ios-native/Vamoverse/CoachCancelDialog.swift', 'utf8')
const move = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')

describe('coach session cancel + move (build #11, mock details order)', () => {
  it('shows Edit / Move before the Cancel section', () => {
    const moveAt = manage.indexOf('CoachMoveSheet(session: s')
    const cancelAt = manage.indexOf('CancelSessionSection(session: s')
    expect(moveAt).toBeGreaterThan(-1)
    expect(cancelAt).toBeGreaterThan(moveAt)
    expect(manage).toContain('.accessibilityIdentifier("manage.move")')
    expect(manage).toContain('.accessibilityIdentifier("compact.move")')
  })

  it('drives the single-session dialog from roster copy with no reason field', () => {
    expect(manage).toContain('CoachCancelDialog(title: copy.title, message: copy.body, confirmLabel: copy.confirm)')
    expect(manage).toContain('SessionCancelCopy.rosterInput(')
    expect(manage).not.toContain('ReasonSheet')
    expect(manage).not.toContain('Cancel this lesson / Keep it')
    expect(manage).not.toContain('Cancel this lesson')
  })

  it('sends day cancels to the cancel-day screen instead of cancelling inline', () => {
    expect(manage).toContain('navigator.open(.cancelDay(date: day), isProvider: true)')
    expect(manage).not.toContain('.sessionsCancelDay')
  })

  it('the shared dialog is Cancel (red) / Back with no reason field', () => {
    expect(dialog).toContain('.accessibilityIdentifier("cancel.confirm")')
    expect(dialog).toContain('Button("Back")')
    expect(dialog.toLowerCase()).not.toContain('reason')
  })

  it('the Move sheet defers scope to the EmeraldPearl sheet, with clash dialog and told toast', () => {
    for (const s of [
      'CoachMoveScopeSheet(',
      'Button("This date only")',
      'Button("This and future dates")',
      'fromSessionId: session.id',
      'addingTimeInterval(86400)',
      'SessionMoveClash.isClash(reason: error.reason)',
      'Button(SessionMoveClash.moveAnyway)',
      'api.run(.sessionsMove, input)',
      'api.run(.offeringsMoveDates, input)',
      '"Moved."',
      'families are told',
      'people are told',
    ]) expect(move).toContain(s)
  })

  it('the Move sheet shows New day and New time without scrolling', () => {
    expect(move).toContain('.navigationTitle("Move")')
    expect(move).toContain('.presentationDetents([.large])')
    expect(move).toContain('FormDateTimeRow(label: "New day", selection: $day, identifier: "move.day")')
    expect(move).toContain('FormDateTimeRow(label: "New time", selection: $time, components: [.hourAndMinute], identifier: "move.time")')
    expect(move).not.toContain('Text("Move").font(.headline)')
  })

  it('the clash check runs on the chosen day and time', () => {
    expect(move.split('Zoned.strings(time, timeZone: session.timezone)')).toHaveLength(3)
    expect(move.split('Zoned.strings(day, timeZone: session.timezone)')).toHaveLength(3)
  })

  it('the sheet has Where and the told card', () => {
    for (const s of [
      'FormField("Where", text: $place, identifier: "move.where")',
      '.accessibilityIdentifier("move.toldTitle")',
      '.accessibilityIdentifier("move.toldNames")',
      'Silence counts as OK;',
      'families") will be told',
      'people") will be told',
    ]) expect(move).toContain(s)
  })
})
