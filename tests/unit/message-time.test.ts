import { describe, expect, it } from 'vitest'
import { civilDay, messageTime } from '@/lib/message-time'

const LA = 'America/Los_Angeles'
const NOW = new Date('2026-12-04T22:30:00Z')

describe('messageTime', () => {
  it('shows only the time for today in the viewer zone', () => {
    expect(messageTime('2026-12-04T17:40:00Z', LA, NOW)).toBe('9:40 AM')
    expect(messageTime('2026-12-04T22:20:00Z', LA, NOW)).toBe('2:20 PM')
  })

  it('keeps the time on older rows and adds the date, with the year only when it differs', () => {
    expect(messageTime('2026-12-03T17:40:00Z', LA, NOW)).toBe('Dec 3, 9:40 AM')
    expect(messageTime('2026-01-09T20:05:00Z', LA, NOW)).toBe('Jan 9, 12:05 PM')
    expect(messageTime('2025-12-31T23:59:00Z', LA, NOW)).toBe('Dec 31, 2025, 3:59 PM')
  })

  it('decides today by the viewer civil date, not elapsed hours or UTC', () => {
    const justAfterMidnight = new Date('2026-12-05T08:10:00Z')
    expect(messageTime('2026-12-05T07:50:00Z', LA, justAfterMidnight)).toBe('Dec 4, 11:50 PM')
    expect(messageTime('2026-12-05T08:05:00Z', LA, justAfterMidnight)).toBe('12:05 AM')
    expect(messageTime('2026-12-05T01:00:00Z', 'Asia/Tokyo', new Date('2026-12-05T02:00:00Z'))).toBe('10:00 AM')
    expect(messageTime('2026-12-04T14:59:00Z', 'Asia/Tokyo', new Date('2026-12-05T02:00:00Z'))).toBe('Dec 4, 11:59 PM')
  })

  it('uses plain spaces so the text is stable', () => {
    expect(messageTime('2026-12-04T17:40:00Z', LA, NOW)).not.toMatch(/[\u202f\u00a0]/)
  })
})

describe('civilDay', () => {
  it('is the viewer-local Gregorian date across DST changes', () => {
    expect(civilDay('2026-03-08T07:59:00Z', LA)).toBe('2026-03-07')
    expect(civilDay('2026-03-08T08:00:00Z', LA)).toBe('2026-03-08')
    expect(civilDay('2026-03-09T06:59:00Z', LA)).toBe('2026-03-08')
    expect(civilDay('2026-03-09T07:00:00Z', LA)).toBe('2026-03-09')
    expect(civilDay('2026-11-01T06:59:00Z', LA)).toBe('2026-10-31')
    expect(civilDay('2026-11-01T07:00:00Z', LA)).toBe('2026-11-01')
    expect(civilDay('2026-11-02T07:59:00Z', LA)).toBe('2026-11-01')
    expect(civilDay('2026-11-02T08:00:00Z', LA)).toBe('2026-11-02')
  })
})
