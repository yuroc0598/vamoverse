import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// Source pins: coach booking-details "Message X" fails audibly and opens the
// thread on success (Message-Maya class).
const app = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')

describe('coach booking message button fails audibly', () => {
  it('routes the compact Message button through perform + conversation open', () => {
    const screen = app('ManageSessionScreen.swift')
    expect(screen).toContain('.accessibilityIdentifier("compact.message")')
    expect(screen).toContain('Button { Task { await messagePlayers() } }')
    expect(screen).toContain('MessageStartTarget.input(kind: s.kind, offeringId: s.offeringId, bookedPlayerIds: players)')
    expect(screen).toContain('try await store.api.run(.messagesStart, target)')
    expect(screen).toContain('navigator.open(.conversation(id: started.threadId), isProvider: true)')
    expect(screen).toContain('navigator.open(.conversation(id: started.threadId), isProvider: true)')
  })
})
