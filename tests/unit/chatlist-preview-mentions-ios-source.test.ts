import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
const list = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')
describe('chat list group preview resolves mentions (no raw @member)', () => {
  it('MessageThread decodes server mentionSpans for the last message', () => {
    expect(models).toContain('public let mentionSpans: [MentionSpan]?')
    expect(models).toContain('mentionSpans: try c.decodeIfPresent([MentionSpan].self, forKey: .mentionSpans)')
  })
  it('preview resolves spans with viewer-aware labels, keeping the mine prefix', () => {
    expect(list).toContain('MentionText.plain(body: last, spans: thread.mentionSpans)')
    expect(list).toContain('mePrefix + resolved')
  })
  it('copy preserves spans across with()', () => {
    expect(list).toContain('mentionSpans: mentionSpans')
  })
})
