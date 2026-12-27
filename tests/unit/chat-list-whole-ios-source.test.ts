import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('a very full chat stays usable (iPhone)', () => {
  it('both chat pages draw all their rows, a lazy list with cards of different heights froze the app', () => {
    const lists = inbox.split('ScrollViewReader { proxy in').slice(1).map((part) => part.slice(0, part.indexOf('.chatThreadBackground()')))
    const chats = lists.filter((part) => part.includes('groupRowsView(conversation'))
    expect(chats).toHaveLength(2)
    for (const chat of chats) {
      expect(chat).not.toContain('LazyVStack')
      expect(chat).toContain('VStack(spacing: 8)')
      expect(chat).toContain('.frame(maxWidth: .infinity)')
    }
  })
})
