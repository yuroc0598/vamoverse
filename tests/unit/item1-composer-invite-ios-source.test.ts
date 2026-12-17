import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/InviteSheet.swift', 'utf8')
const plus = readFileSync('ios-native/Vamoverse/ChatPlusTray.swift', 'utf8')

describe('item 1 composer invite (coach-only +)', () => {
  it('drops the nav Invite capsule, keeps Book', () => {
    expect(inbox).not.toContain('accessibilityIdentifier("conversation.invite")')
    expect(inbox).toContain('ProviderBookEntry.label')
  })

  it('composer + opens the tray, Invite tile drives the player chooser', () => {
    expect(inbox).toContain('Button { tray = .tiles } label: {')
    expect(inbox).not.toContain('confirmationDialog("Invite"')
    expect(inbox).toContain('ChatPlusTray(panel:')
    expect(inbox).toContain('onInvitePlayers: { inviteTrayPlayers($0) }')
  })

  it('InviteSheet keeps the lesson title on single, groupTitle on multi', () => {
    expect(sheet).toContain('isMulti ? (pickedNames.map(InviteKidPickerCopy.groupTitle) ?? "Invite") : "Invite to a lesson"')
  })
})

describe('composer Send keeps the keyboard up (77-17)', () => {
  it('Send never resigns first responder: send + refocus, no endEditingThen bounce', () => {
    expect(inbox).toContain('requestedSelection = nil\n                    send()\n                    focusRequest += 1')
    expect(inbox).not.toContain('endEditingThen {\n                        send()')
  })
})

describe('composer mention query survives stalled selection (78-2)', () => {
  it('falls back to end-of-text caret when selection delivery stalls', () => {
    expect(inbox).toContain('private var caret: Int? {')
    expect(inbox).toContain('selection.length == 0 ? selection.location : NSMaxRange(selection)')
    expect(inbox).toContain('if query == nil && draft.text.isEmpty { roster = nil; rosterContext = nil }')
    expect(inbox).toContain('guard group, !sending, let caret else { return nil }')
  })

  it('mention pick uses the same caret the query was built with', () => {
    expect(inbox).toContain('guard rosterContext?.accepts(context) == true, let ref = member.mention, let caret, query == active else { return }')
    expect(inbox).toContain('draft.select(ref: ref, label: member.label, query: active, caret: caret)')
  })

  it('tray Send buttons carry distinct AX labels (never bare Send)', () => {
    expect(plus).toContain('axLabel: "Send contact"')
    expect(plus).toContain('axLabel: "Send location"')
    expect(plus).toContain('.accessibilityLabel(axLabel)')
    expect(plus).toContain('identifier: "chat.tray.contact.send"')
  })
})
