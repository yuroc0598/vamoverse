import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const rows = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', 'utf8')

const summary = inbox.slice(inbox.indexOf('private struct ThreadEventsSummary'), inbox.indexOf('struct ConversationScreen'))

describe('chat system-update strip (collapsed + expansion)', () => {
  it('renders the collapsed strip with today count, labels and disclosure toggle', () => {
    expect(summary).toContain('UpdateRuns.label(count: recapCount, day: recapDay')
    expect(summary).toContain('.accessibilityIdentifier("conversation.updatesToggle")')
    expect(summary).toContain('collapsed.toggle()')
  })

  it('expands into recap info lines keyed per recap id with detail, cue and weekday date', () => {
    expect(summary).toContain('.accessibilityIdentifier("conversation.recap.\\(row.id)")')
    expect(summary).toContain('ViewerName.text(row.detail, spans: row.personSpans, viewerId: viewer)')
    expect(summary).toContain('UpdateRuns.displayDate(row.date')
    expect(summary).toContain('row.detail')
    expect(summary).toContain('row.date')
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
