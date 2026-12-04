import { describe, expect, it } from 'vitest'
import { ambiguousOffsetText, gmtOffsetText } from '@/lib/time'

describe('gmtOffsetText', () => {
  it('prints the shared known answers with a true minus sign and plain GMT for zero', () => {
    expect([-25200, -28800, 0, 3600, 19800, -34200, 20700, 46800].map(gmtOffsetText)).toEqual(['GMT−7', 'GMT−8', 'GMT', 'GMT+1', 'GMT+5:30', 'GMT−9:30', 'GMT+5:45', 'GMT+13'])
  })
})

describe('ambiguousOffsetText', () => {
  it('names the real offset on BOTH occurrences of a repeated wall time and on nothing else', () => {
    expect(ambiguousOffsetText('2026-11-01T08:30:00Z', 'America/Los_Angeles')).toBe('GMT−7')
    expect(ambiguousOffsetText('2026-11-01T09:30:00Z', 'America/Los_Angeles')).toBe('GMT−8')
    expect(ambiguousOffsetText('2026-11-01T07:30:00Z', 'America/Los_Angeles')).toBeNull()
    expect(ambiguousOffsetText('2026-11-01T10:30:00Z', 'America/Los_Angeles')).toBeNull()
    expect(ambiguousOffsetText('2026-10-25T00:30:00Z', 'Europe/London')).toBe('GMT+1')
    expect(ambiguousOffsetText('2026-10-25T01:30:00Z', 'Europe/London')).toBe('GMT')
    expect(ambiguousOffsetText('2026-10-24T23:30:00Z', 'Europe/London')).toBeNull()
  })

  it('leaves ordinary times, a skipped spring-forward hour and fixed-offset zones unlabelled', () => {
    expect(ambiguousOffsetText('2026-12-05T02:00:00Z', 'America/Los_Angeles')).toBeNull()
    expect(ambiguousOffsetText('2026-03-08T09:30:00Z', 'America/Los_Angeles')).toBeNull()
    expect(ambiguousOffsetText('2026-03-08T10:30:00Z', 'America/Los_Angeles')).toBeNull()
    expect(ambiguousOffsetText('2026-12-05T12:30:00Z', 'Asia/Kolkata')).toBeNull()
  })

  it('handles a half-hour fall-back and accepts a string or a Date', () => {
    expect(ambiguousOffsetText('2026-04-04T14:45:00Z', 'Australia/Lord_Howe')).toBe('GMT+11')
    expect(ambiguousOffsetText(new Date('2026-04-04T15:15:00Z'), 'Australia/Lord_Howe')).toBe('GMT+10:30')
  })
})
