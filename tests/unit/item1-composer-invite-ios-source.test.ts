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
