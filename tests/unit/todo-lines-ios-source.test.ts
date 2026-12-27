import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const lines = readFileSync('ios-native/Vamoverse/TodoLines.swift', 'utf8')
const thread = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')
const moves = readFileSync('ios-native/Vamoverse/MoveCardViews.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/TodoThread.swift', 'utf8')

describe('iOS To-do day leaf (303)', () => {
  it('one shared leaf renders the day in session color and hides with no day', () => {
    expect(lines).toContain('struct TodoDayLeaf')
    expect(lines).toContain('TodoLineFormat.leaf(')
    expect(lines).toContain('KindStyle.typeFillInk(sessionKind')
    expect(lines).toContain('frame(width: 48, height: 50)')
    expect(thread).toContain('TodoDayLeaf(days: item.days')
    expect(moves).toContain('TodoDayLeaf(days: item.days')
  })

  it('several days show the month over a range or list', () => {
    expect(kit).toContain('\\(firstDay)–\\(lastDay)')
    expect(kit).toContain('\\(firstDay) +\\(dayNumbers.count - 1)')
    expect(kit).toContain('joined(separator: ", ")')
  })
})

describe('iOS To-do bill lines (303)', () => {
  it('bills show the title, amount on the right, pay-by due and who is paid', () => {
    expect(thread).toContain('item.kind == "pay"')
    expect(thread).toContain('TodoBillRow(item:')
    expect(lines).toContain('struct TodoBillRow')
    expect(lines).toContain('todo.amount.')
    expect(lines).toContain('to \\(payee.name)')
    expect(kit).toContain('Pay by \\(dayDate(')
  })

  it('I paid is a filled button and Pay keeps the primary style', () => {
    expect(thread).toContain('fillSecondary')
    expect(lines).toContain('0xE8F1EC')
    expect(lines).toContain('0x335746')
  })
})

describe('iOS To-do due labels (303)', () => {
  it('generic lines show a due capsule and answers say Answer by', () => {
    expect(thread).toContain('TodoDueCapsule(dueAt:')
    expect(kit).toContain('MoveCardFormat.dueLabel(dueAt:')
  })
})
