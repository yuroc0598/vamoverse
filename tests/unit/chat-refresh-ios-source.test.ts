import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('chat list open-list refresh (return-gap)', () => {
  it('polls threads quietly while the chat tab is open', () => {
    expect(inbox).toContain('Task.sleep(for: .seconds(15))')
    expect(inbox).toContain('navigator.selected == .chat && trimmed.isEmpty && deleting == nil && moreThread == nil && phase == .active')
  })
  it('menu rows use the plain label-closure pattern', () => {
    expect(inbox).toContain('.buttonStyle(.plain)')
    expect(inbox).toContain('Text(swipe.label)')
  })
})
