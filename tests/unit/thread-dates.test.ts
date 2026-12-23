import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { isCivilDate, threadDateLabel, threadDateTimeRange, threadSessionCivilDate } from '@/lib/thread-dates'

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
  test('ranges compact to mock form with date-only fallback', () => {
    expect(threadDateTimeRange('2026-12-02T18:00:00-08:00', '2026-12-02T19:30:00-08:00', 'America/Los_Angeles')).toBe('6–7:30 PM')
    expect(threadDateTimeRange('2026-12-02T18:15:00-08:00', '2026-12-02T19:30:00-08:00', 'America/Los_Angeles')).toBe('6:15–7:30 PM')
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
