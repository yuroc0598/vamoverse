import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const moves = readFileSync('ios-native/Vamoverse/MoveCardViews.swift', 'utf8')

describe('iOS coach answer to a move request (268, 272)', () => {
  it('a coach answer calls the coach endpoint with yes or no', () => {
    expect(moves).toContain('sendCoachAnswer(card: current, choice: "yes")')
    expect(moves).toContain('sendCoachAnswer(card: current, choice: "no")')
    expect(moves).toContain('.answerCoachMoveRequest')
  })

  it('decline opens the answers page for a class or a cancel, else declines at once', () => {
    expect(moves).toContain('current.kind == "class" || current.ifDeclined == "cancel"')
    expect(moves).toContain('openAnswers(changeId: current.changeId')
  })

  it('the To do line names the other dates of a multi-date request', () => {
    expect(moves).toContain('MoveCardShown.multiDatesLine(card: change')
  })
})
