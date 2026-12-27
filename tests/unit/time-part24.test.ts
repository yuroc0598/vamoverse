import { describe, expect, it } from 'vitest'
import { timePart24 } from '@/lib/time'

describe('timePart24 (camp edit)', () => {
  it('reads 24-hour hours and minutes whatever the runtime locale pack', () => {
    expect(timePart24(new Date('2026-12-21T15:00:00-08:00'), 'America/Los_Angeles')).toBe('15:00')
    expect(timePart24(new Date('2026-12-21T00:00:00-08:00'), 'America/Los_Angeles')).toBe('00:00')
    expect(timePart24(new Date('2026-12-21T12:00:00-08:00'), 'America/Los_Angeles')).toBe('12:00')
    expect(timePart24(new Date('2026-12-21T09:30:00-08:00'), 'America/Los_Angeles')).toBe('09:30')
  })
})
