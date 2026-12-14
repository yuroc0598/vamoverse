import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8')

describe('cancel names the invitee kid, not the thread peer', () => {
  it('invitee first name comes from the update personSpans', () => {
    expect(inbox).toContain('private func inviteFirstName(_ message: ChatMessage, viewerId: String?) -> String?')
    expect(inbox).toContain('message.personSpans.first(where: { $0.userId != viewerId })?.name')
  })

  it('direct card uses the invitee name with peer fallback', () => {
    expect(inbox).toContain('cancelFirstName: inviteFirstName(message, viewerId: viewerId) ?? peerFirstName')
  })
})
