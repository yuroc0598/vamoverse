import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
describe('day dividers read Today once, Yesterday, date (87.5)', () => {
  it('labels Today and Yesterday before dates', () => {
    expect(rows).toContain('if let today, day == today { return "Today" }')
    expect(rows).toContain('{ return "Yesterday" }')
  })
  it('computes one heading per day once from rendered order', () => {
    expect(rows).toContain('public static func firstOfDay(_ rows: [ChatRow]) -> Set<String>')
    expect(inbox).toContain('UpdateRuns.firstOfDay(rows)')
    expect(inbox).toContain('if firstOfDay.contains(message.id) {')
    expect(inbox).toContain('groupRowsView(conversation, threadKind: conversation.thread.kind)')
    expect(inbox).toContain('directRowsView(conversation, threadKind: conversation.thread.kind)')
  })
  it('keeps run compression with count-only summaries', () => {
    expect(inbox).toContain('UpdateRuns.label(count: run.messages.count)')
    expect(rows).toContain('public static func label(count: Int) -> String')
  })
})
