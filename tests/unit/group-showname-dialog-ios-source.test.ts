import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: 246c — one presentation per view; the show-name dialog lives on
// its own row so tapping it presents (a second dialog on the same List
// swallows the first presentation and the tap goes nowhere).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('group show-name dialog presentation (246c)', () => {
  it('hosts the show-name dialog on its row and keeps only Leave on the list', () => {
    const screen = app('InboxScreens.swift')
    expect(screen).toContain('.accessibilityIdentifier("group.settings.showName")')
    const rowIdx = screen.indexOf('.accessibilityIdentifier("group.settings.showName")')
    const dialogIdx = screen.indexOf('.confirmationDialog(GroupChatCopy.showNameConfirmTitle')
    const leaveIdx = screen.indexOf('.confirmationDialog(GroupChatCopy.leaveConfirmTitle')
    expect(dialogIdx).toBeGreaterThan(0)
    expect(leaveIdx).toBeGreaterThan(0)
    expect(dialogIdx - rowIdx).toBeGreaterThan(0)
    expect(dialogIdx - rowIdx).toBeLessThan(1200)
    const listSpan = screen.slice(screen.indexOf('return List {'), leaveIdx)
    expect(listSpan).not.toContain('showNameConfirmTitle')
    expect(screen).toContain('Button(GroupChatCopy.showNameConfirmButton) { Task { await setShowName(true, intended: intent.context, warning: intent.warning) } }')
    const listDialogs = screen.match(/\.confirmationDialog\(GroupChatCopy\.(showNameConfirmTitle|leaveConfirmTitle)/g) ?? []
    expect(listDialogs.filter((m) => m.includes('showNameConfirmTitle'))).toHaveLength(1)
    expect(listDialogs.filter((m) => m.includes('leaveConfirmTitle'))).toHaveLength(1)
  })
})
