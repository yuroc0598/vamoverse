import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/InviteSheet.swift', 'utf8')

describe('item 1 composer invite (coach-only +)', () => {
  it('drops the nav Invite capsule, keeps Book', () => {
    expect(inbox).not.toContain('accessibilityIdentifier("conversation.invite")')
    expect(inbox).toContain('ProviderBookEntry.label')
  })

  it('composer gains a coach-only + with Invite-to-a-lesson dialog', () => {
    expect(inbox).toContain('var canInvite = false')
    expect(inbox).toContain('accessibilityIdentifier("conversation.invitePlus")')
    expect(inbox).toContain('Button("Invite to a lesson") { onInvite?() }')
    expect(inbox).toContain('canInvite: (session.account?.isProvider ?? false) && !inviteCandidates(conversation.thread).isEmpty')
    expect(inbox).toContain('onInvite: { beginInvite(conversation.thread) }')
    expect(inbox).toContain('Button("Cancel", role: .cancel) {}')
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
    expect(inbox).toContain('if selection == nil, !draft.text.isEmpty { return draft.text.utf16.count }')
    expect(inbox).toContain('guard group, !sending, let caret else { return nil }')
  })

  it('mention pick uses the same caret the query was built with', () => {
    expect(inbox).toContain('guard rosterContext?.accepts(context) == true, let ref = member.mention, let caret, query == active else { return }')
    expect(inbox).toContain('draft.select(ref: ref, label: member.label, query: active, caret: caret)')
  })
})
