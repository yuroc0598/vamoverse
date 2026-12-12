import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: group Settings clean-room — a SINGLE alert-equivalent
// presentation on the List driven by GroupConfirm (show-name + leave share one
// presentation); the show-name row is a switch button with optimistic flip
// state and revert-on-failure, no Toggle, no machine gate.
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('group show-name presentation (clean room)', () => {
  it('drives one list presentation from GroupConfirm with a switch-button row', () => {
    const screen = app('InboxScreens.swift')
    expect(screen).toContain('private enum GroupConfirm')
    expect(screen).toContain('case showName(ShowIntent)')
    expect(screen).toContain('case leave(GroupContext)')
    expect(screen).toContain('@State private var confirm: GroupConfirm?')
    expect(screen).toContain('SwitchButton(on: showFlip.shown, action:')
    expect(screen).toContain('cardId: "group.confirm.card"')
    expect(screen).toContain('goId: "group.confirm.go"')
    expect(screen).toContain('backId: "group.confirm.back"')
    expect(screen).not.toContain('.confirmationDialog(confirmTitle')
    expect(screen).toContain('showFlip.reseed(shown)')
    const rowIdx = screen.indexOf('.accessibilityIdentifier("group.settings.showName")')
    const rowSpan = screen.slice(rowIdx, rowIdx + 400)
    expect(rowSpan).not.toContain('.disabled(')
    expect(rowSpan).not.toContain('.confirmationDialog(')
    expect(rowSpan).not.toContain('.epRow()')
    expect(rowSpan).not.toContain('Toggle(')
  })
})
