import { describe, expect, it } from 'vitest'
import { chatEventDayList } from '@/lib/chat-event-dates'

describe('Chat trailing event dates', () => {

describe('camp and tournament day lists (296)', () => {
  it.each([
    [[], null],
    [['2026-12-12'], 'Dec 12'],
    [['2026-12-21', '2026-12-23'], 'Dec 21, 23'],
    [['2026-12-28', '2026-12-29', '2026-12-30'], 'Dec 28–30'],
    [['2026-12-21', '2026-12-22', '2026-12-24'], 'Dec 21–22, 24'],
    [['2026-12-30', '2027-01-02'], 'Dec 30, Jan 2'],
    [['2026-13-01'], null],
    [['2026-12-21', '2026-12-21'], 'Dec 21'],
  ])('lists %s as %s', (dates, expected) => {
    expect(chatEventDayList(dates as string[])).toBe(expected)
  })
})
})
