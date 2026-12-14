import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const commands = kit('PlayerCommands.swift')
const inbox = read('InboxScreens.swift')

describe('Collapsed updates row exact string (34 updates)', () => {
  it('builds "N updates today · l1 · l2 · l3 +N" on the model, used verbatim by the band', () => {
    expect(commands).toContain('public var collapsedSummary: String')
    expect(commands).toContain('Array(labels.prefix(3)).joined(separator: ", ")')
    expect(commands).toContain('" +\\(labels.count - 3)"')
    expect(commands).toContain('"\\(todayCount) updates today"')
    expect(inbox).toContain('UpdateRuns.label(count: run.messages.count')
    expect(inbox).not.toContain('recapCount')
    expect(inbox).not.toContain('events.labels.prefix(3)')
  })

  it('never groups identical labels with ×N', () => {
    expect(commands).not.toContain('×')
    expect(inbox).not.toContain('×')
  })

  it('lists the strip per update in time order, first 3 then +N', () => {
    expect(kit('ChatRows.swift')).toContain('titles.prefix(3).joined(separator: ", ")')
    expect(kit('ChatRows.swift')).toContain('+\\(titles.count - 3)')
  })
})
