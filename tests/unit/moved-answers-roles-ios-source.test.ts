import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const inbox = read('InboxScreens.swift')

describe('Moved answers render for every viewer role (P1)', () => {
  it('wires OK to moveAnswer and Can\'t make it to cancel on inline, recap and fallback lines', () => {
    expect(inbox).toContain('case (ChatRowCopy.bookingMovedKind, false):')
    expect(inbox).toContain('bookingsMoveAnswer, MoveAnswerInput(bookingId: bookingId)')
    expect(inbox).toContain('case (ChatRowCopy.bookingMovedKind, true):')
    expect(inbox).toContain('bookingsCancel, UpdateAnswerInput(bookingId: bookingId)')
    expect(inbox).toContain('UpdateAnswerButtons(kind: message.updateKind, bookingId: message.updateBookingId')
    expect(inbox).toContain('UpdateAnswerButtons(kind: row.kind, bookingId: row.bookingId')
  })

  it('keys answers off kind and null-path only, with no viewer or role gate', () => {
    expect(inbox).toContain('action.path == nil, canAnswer(second: second)')
    const gate = inbox.match(/private func canAnswer\(second: Bool\) -> Bool \{[\s\S]*?\n    \}/)?.[0] ?? ''
    expect(gate).not.toBe('')
    expect(gate).not.toMatch(/isProvider|coachSide|account/)
  })
})
