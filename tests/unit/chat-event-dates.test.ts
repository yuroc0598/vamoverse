import { describe, expect, it } from 'vitest'
import { chatEventDates, chatEventDayList } from '@/lib/chat-event-dates'

describe('Chat trailing event dates', () => {
  it.each([
    ['2026-12-12', '2026-12-12', 'Dec 12'],
    ['2026-12-28', '2026-12-30', 'Dec 28–30'],
    ['2026-06-15', '2026-08-14', 'Jun 15–Aug 14'],
    ['2026-12-30', '2027-01-02', 'Dec 30, 2026–Jan 2, 2027'],
    ['2028-02-29', '2028-03-01', 'Feb 29–Mar 1'],
    ['2026-03-08', '2026-03-09', 'Mar 8–9'],
  ])('formats %s through %s as %s', (startDate, endDate, expected) => {
    expect(chatEventDates({ startDate, endDate })).toBe(expected)
  })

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

  it.each([
    ['2026-02-29', '2026-03-01'],
    ['2026-04-31', '2026-05-01'],
    ['2026-13-01', '2027-01-01'],
    ['2026-09-00', '2026-10-01'],
    ['2026-04-05T00:00:00Z', '2026-04-05'],
    ['2026-04-06', '2026-04-05'],
  ])('rejects an invalid civil range %s through %s', (startDate, endDate) => {
    expect(chatEventDates({ startDate, endDate })).toBeNull()
  })
})
