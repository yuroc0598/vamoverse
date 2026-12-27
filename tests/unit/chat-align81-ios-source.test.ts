import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')

describe('81 chat visual alignment (v3)', () => {
  it('series header shows N dates, date-prefixed preview and newest time; children indented', () => {
    expect(inbox).toContain('ChatList.dateLabel(latest.title)) · \\(ChatList.preview(latest))')
    expect(inbox).toContain('group.latest?.lastMessageAt { ChatRowTime(at: at) }')
    expect(inbox).toContain('ForEach(group.dates) { seriesChildLine(threadRow($0, pins: pins, seriesChild: true)) }')
  })
  it('mention caret survives prediction selections; roster kept across transient nils', () => {
    expect(inbox).toContain('selection.length == 0 ? selection.location : NSMaxRange(selection)')
    expect(inbox).toContain('if query == nil && draft.text.isEmpty { roster = nil; rosterContext = nil }')
  })
})
