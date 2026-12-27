import { describe, expect, it } from 'vitest'
import { ARCHIVE_CHOICES, archiveChoiceLabel, comingDateCount, dateChatMode, datesToggleLabel, parentOfLine, visibleDateRows } from '@/lib/date-chats'

const row = (over: Record<string, unknown> = {}) => ({ threadId: 'c_1', archived: false, past: false, ...over })

describe('class chats (23-25, 134, 305, 306, 308)', () => {
  it('shows dates that are not archived, and counts coming ones only', () => {
    const dates = [row({}), row({ past: true }), row({ archived: true, threadId: 'c_old' })]
    expect(visibleDateRows(dates)).toHaveLength(2)
    expect(comingDateCount(dates)).toBe(1)
  })

  it('tells one chat from one per date, for the host and for others', () => {
    expect(dateChatMode('one', [row({})])).toBe('one')
    expect(dateChatMode('dates', [row({ threadId: null })])).toBe('dates')
    expect(dateChatMode(undefined, [row({ threadId: null, archived: true })])).toBe('one')
    expect(dateChatMode(undefined, [row({})])).toBe('dates')
    expect(dateChatMode(undefined, [])).toBe('dates')
  })

  it('names whose parent somebody is, for the host only (308)', () => {
    expect(parentOfLine([])).toBeNull()
    expect(parentOfLine(['Max'])).toBe('Max’s parent')
    expect(parentOfLine(['Max Kim', 'Leo Kim'])).toBe('Max’s and Leo’s parent')
    expect(parentOfLine(['Dave Chen'], 'Dave Chen')).toBeNull()
    expect(parentOfLine(['Dave Chen', 'Max'], 'Dave Chen')).toBe('Max’s parent')
  })

  it('offers the six archive choices (305)', () => {
    expect(ARCHIVE_CHOICES).toEqual([0, 1, 2, 4, 8, null])
    expect(archiveChoiceLabel(0)).toBe('Right after the date')
    expect(archiveChoiceLabel(1)).toBe('After 1 week')
    expect(archiveChoiceLabel(2)).toBe('After 2 weeks')
    expect(archiveChoiceLabel(null)).toBe('Never')
  })

  it('counts the dates on the row (306)', () => {
    expect(datesToggleLabel(1)).toBe('1 date')
    expect(datesToggleLabel(3)).toBe('3 dates')
  })
})
