import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { isCivilDate, stripDateCount, threadDateLabel, threadDateTimeRange, threadDateTimeStart, threadSessionCivilDate } from '@/lib/thread-dates'

describe('thread dates (build 83 F)', () => {
  test('labels civil dates without zone shift', () => {
    expect(threadDateLabel('2026-12-14')).toBe('Mon, Dec 14')
    expect(threadDateLabel('2026-11-30')).toBe('Mon, Nov 30')
  })
  test('rejects non-dates', () => {
    expect(threadDateLabel('Dec 14')).toBe(null)
    expect(threadDateLabel('2026-13-40')).toBe(null)
    expect(isCivilDate(null)).toBe(false)
    expect(isCivilDate('/messages/abc')).toBe(false)
  })

  test('starts a date top with its own meridiem', () => {
    expect(threadDateTimeStart('2026-12-26T18:00:00-08:00', 'America/Los_Angeles')).toBe('6 PM')
    expect(threadDateTimeStart('2026-12-26T18:30:00-08:00', 'America/Los_Angeles')).toBe('6:30 PM')
    expect(threadDateTimeStart('2026-12-26T11:00:00-08:00', 'America/Los_Angeles')).toBe('11 AM')
    expect(threadDateTimeStart(null, 'America/Los_Angeles')).toBe(null)
  })

  test('strips a trailing people count off a date subtitle', () => {
    expect(stripDateCount('10:30 AM · 2 kids')).toBe('10:30 AM')
    expect(stripDateCount('6 PM · 2 players')).toBe('6 PM')
    expect(stripDateCount('Sat, Dec 26 · 1 family')).toBe('Sat, Dec 26')
    expect(stripDateCount('Sat, Dec 26')).toBe('Sat, Dec 26')
    expect(stripDateCount(null)).toBe(null)
  })
  test('ranges compact to mock form with date-only fallback', () => {
    expect(threadDateTimeRange('2026-12-02T18:00:00-08:00', '2026-12-02T19:30:00-08:00', 'America/Los_Angeles')).toBe('6–7:30 PM')
    expect(threadDateTimeRange('2026-12-02T18:15:00-08:00', '2026-12-02T19:30:00-08:00', 'America/Los_Angeles')).toBe('6:15–7:30 PM')
    expect(threadDateTimeRange('2026-12-06T09:00:00-08:00', '2026-12-06T10:00:00-08:00', 'America/Los_Angeles')).toBe('9–10 AM')
    expect(threadDateTimeRange(null, '2026-12-02T19:30:00-08:00', 'America/Los_Angeles')).toBe(null)
    expect(threadDateTimeRange('2026-12-02T18:00:00-08:00', null, 'America/Los_Angeles')).toBe(null)
    expect(threadDateTimeRange('2026-12-02T18:00:00-08:00', '2026-12-02T19:30:00-08:00', null)).toBe(null)
    expect(threadDateTimeRange('nope', '2026-12-02T19:30:00-08:00', 'America/Los_Angeles')).toBe(null)
  })
  test('rows render time and preview when present, date plus empty line otherwise', () => {
    const source = readFileSync('src/components/chat/thread-date-rows.tsx', 'utf8') as string
    expect(source).toContain('threadDateTimeRange(')
    expect(source).toContain("d.preview?.trim() ? d.preview : THREAD_COPY.noMessages")
    expect(source).toContain('${label} · ${range}')
  })
  test('session civil date matches rows to the thread session', () => {
    expect(threadSessionCivilDate('2026-12-20T02:00:00Z', 'America/Los_Angeles')).toBe('2026-12-19')
    expect(threadSessionCivilDate('2026-12-20T17:00:00Z', 'America/Los_Angeles')).toBe('2026-12-20')
    expect(threadSessionCivilDate(null, 'America/Los_Angeles')).toBe(null)
    expect(threadSessionCivilDate('2026-12-20T17:00:00Z', null)).toBe(null)
    expect(threadSessionCivilDate('nope', 'America/Los_Angeles')).toBe(null)
  })
})
