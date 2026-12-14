import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const kit = (file: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${file}`, 'utf8')

describe('Group update lines render payload buttons (235)', () => {
  it('renders navigation buttons and answers in the group neutral line, like the 1:1 cell', () => {
    expect(inbox).toContain('private func groupNeutralLine(_ message: ChatMessage) -> some View {')
    expect(inbox).toContain('Button { activateUpdate(message.id, expecting: link, rendered: rendered) } label: {')
    expect(inbox).toContain('UpdateAnswerButtons(kind: message.updateKind, bookingId: message.updateBookingId')
  })

  it('keeps hiding stale received-line buttons on group lines too', () => {
    expect(inbox).toContain('let stale = ChatRowCopy.hidesStaleAction(kind: message.updateKind)')
    expect(inbox).toContain('ChatRowCopy.hidesStaleAction(kind: message.updateKind)')
  })

  it('lets group-thread taps open the resolved link instead of no-op', () => {
    expect(kit('ChatRows.swift')).toContain('ChatList.oneToOneKinds.contains(threadKind) || ChatList.isGroup(threadKind)')
  })

  it('group cue lines get the whole-line 44pt target with pressed fill and navigating tap', () => {
    const group = inbox.slice(inbox.indexOf('private func groupNeutralLine'), inbox.indexOf('private func groupBubbleBody'));
    expect(group).toContain('Button { activateUpdate(message.id, expecting: link, rendered: rendered) } label: {');
    expect(group).toContain('.frame(maxWidth: .infinity, minHeight: 44)');
    expect(group).toContain('.buttonStyle(SyslinePressStyle())');
  })
})
