import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('chat menu leading-icon column (fixed 16pt)', () => {
  it('routes every menu row through one label with a fixed icon frame', () => {
    expect(inbox).toContain('private struct ChatMenuRowLabel: View')
    expect(inbox).toContain('HStack(spacing: 10)')
    expect(inbox).toContain('Image(systemName: systemImage).frame(width: 16)')
    expect(inbox).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
  })

  it('chat plus, group and direct menus all use the shared row label', () => {
    expect(inbox).toContain('ChatMenuRowLabel(title: ChatSearchCopy.menu')
    expect(inbox).toContain('ChatMenuRowLabel(title: GroupDetailsCopy.details')
    expect(inbox).toContain('ChatMenuRowLabel(title: GroupChatCopy.settings')
    expect(inbox).toContain('ChatMenuRowLabel(title: GroupChatCopy.invite')
    expect(inbox).toContain('Image(systemName: item.systemImage).frame(width: 16)')
  })

  it('no menu row keeps the old unframed Label+systemImage construct', () => {
    expect(inbox).not.toContain('Label(ChatSearchCopy.menu, systemImage:')
    expect(inbox).not.toContain('Label(GroupDetailsCopy.details, systemImage:')
    expect(inbox).not.toContain('Label(GroupChatCopy.settings, systemImage:')
    expect(inbox).not.toContain('Label(GroupChatCopy.invite, systemImage:')
  })
})
