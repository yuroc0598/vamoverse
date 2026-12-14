import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')

describe('chat system-update run row (in-thread collapse + expansion)', () => {
  it('renders the in-thread run row with today count, labels and disclosure toggle', () => {
    expect(inbox).toContain('UpdateRuns.label(count: run.messages.count')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.updates")')
    expect(inbox).toContain('toggleRun(run.key)')
    expect(inbox).not.toContain('collapsed.toggle()')
    expect(inbox).not.toContain('conversation.updatesToggle')
  })

  it('expands the run into system lines with detail, cue and time note', () => {
    expect(inbox).toContain('if open { ForEach(run.messages) { directSystemLine($0) } }')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.update.action")')
    expect(inbox).toContain('updateTimeNote(message)')
    expect(inbox).not.toContain('conversation.recap.\\(row.id)')
    expect(inbox).not.toContain('ViewerName.text(row.detail')
  })

  it('individual system lines keep an action button with a 44pt minimum height', () => {
    expect(inbox).toContain('.accessibilityIdentifier("conversation.update.action")')
    expect(inbox).toContain('.frame(minHeight: 44)')
  })
})

describe('system update grouping model', () => {
  it('typed updates are kind system with a filled update kind and title', () => {
    expect(rows).toContain('message.kind == "system"')
    expect(rows).toContain('filled(message.updateKind)')
    expect(rows).toContain('filled(message.updateTitle)')
  })

  it('ThreadEvents carries todayCount, labels and recap', () => {
    expect(commands).toContain('public let todayCount: Int')
    expect(commands).toContain('public let labels: [String]')
    expect(commands).toContain('public let recap: [ThreadEventRecap]')
  })
})
