import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const body = inbox.slice(inbox.indexOf('private var chatBody'), inbox.indexOf('.navigationBarBackButtonHidden(true)'))

describe('a chat that is gone or not there yet still has its Back (iPhone)', () => {
  it('every state without a chat brings the Back button, because the system one is hidden', () => {
    const states = body.slice(body.indexOf('} else if let left {'))
    expect(states.match(/\.toolbar \{ backOnly \}/g)).toHaveLength(3)
    expect(states).toContain('ProgressView()')
    expect(states).toContain('"Something went wrong"')
  })
  it('who left reads why, also after the next look for news', () => {
    expect(inbox).toContain('if let thread = conversation?.thread { left = ClassChats.leftLine(thread) }')
    expect(body.indexOf('} else if let left {')).toBeLessThan(body.indexOf('} else if let failed {'))
  })
})
