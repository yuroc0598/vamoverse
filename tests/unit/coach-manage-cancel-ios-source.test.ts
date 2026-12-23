import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const dialog = readFileSync('ios-native/Vamoverse/CoachCancelDialog.swift', 'utf8')

describe('coach session cancel (build #11, mock single-cancel dialog)', () => {
  it('drives the single-session dialog from roster copy with no reason field', () => {
    expect(manage).toContain('CoachCancelDialog(title: copy.title, message: copy.body, confirmLabel: copy.confirm)')
    expect(manage).toContain('SessionCancelCopy.rosterInput(')
    expect(manage).not.toContain('ReasonSheet')
    expect(manage).not.toContain('Cancel this lesson / Keep it')
  })

  it('sends day cancels to the cancel-day screen instead of cancelling inline', () => {
    expect(manage).toContain('navigator.open(.cancelDay(date: day), isProvider: true)')
    expect(manage).not.toContain('.cancelLessonsOnDay')
  })

  it('the shared dialog is Cancel (red) / Back with no reason field', () => {
    expect(dialog).toContain('.accessibilityIdentifier("cancel.confirm")')
    expect(dialog).toContain('Button("Back")')
    expect(dialog.toLowerCase()).not.toContain('reason')
  })
})
