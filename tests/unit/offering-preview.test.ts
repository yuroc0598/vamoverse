import { describe, expect, it } from 'vitest'
import { nextWeeklyDates, offeringPreview, previewHeading, timeRangeLabel, type PreviewInput } from '@/app/(app)/offerings/offering-preview'

const ZONE = 'America/Los_Angeles'

const base: PreviewInput = {
  kind: 'group', title: '', startDate: '2026-12-03', startTime: '20:00', durationMinutes: 60,
  repeat: 'weekly', repeatWeekdays: [4], repeatEveryWeeks: 1, endDate: '', capacity: 6,
  priceCents: 5500, free: false, where: 'Fremont Tennis Center', timeZone: ZONE, forLabel: null,
}

describe('what players will see (45, 96, 97)', () => {
  it('walks forward by week, honoring extra weekdays and multi-week gaps', () => {
    expect(nextWeeklyDates('2026-12-09', [3], 1, 3)).toEqual(['2026-12-09', '2026-12-16', '2026-12-23'])
    expect(nextWeeklyDates('2026-12-09', [1, 3], 1, 3)).toEqual(['2026-12-09', '2026-12-14', '2026-12-16'])
    expect(nextWeeklyDates('2026-12-09', [3], 2, 2)).toEqual(['2026-12-09', '2026-12-23'])
  })

  it('names no date after the end', () => {
    expect(nextWeeklyDates('2026-12-09', [3], 1, 3, '2026-12-17')).toEqual(['2026-12-09', '2026-12-16'])
    expect(nextWeeklyDates('2026-12-09', [3], 1, 3, '2026-12-23')).toEqual(['2026-12-09', '2026-12-16', '2026-12-23'])
    expect(offeringPreview({ ...base, startDate: '2026-12-03', endDate: '2026-12-11' }).summary).toContain('Next: Dec 3, Dec 10. Repeats until Fri, Dec 11.')
    expect(offeringPreview({ ...base, startDate: '2026-12-03', endDate: '2026-12-02' }).summary).not.toContain('Next')
  })

  it('names the viewer: players, the student, or the child’s parent', () => {
    expect(previewHeading(null)).toBe('Players will see')
    expect(previewHeading('Maya Chen')).toBe('Maya will see')
    expect(previewHeading('Leo · 9 · Dave Kim')).toBe('Dave will see')
  })

  it('compacts the time range onto one period', () => {
    expect(timeRangeLabel('20:00', 60)).toBe('8–9 PM')
    expect(timeRangeLabel('20:00', 90)).toBe('8–9:30 PM')
    expect(timeRangeLabel('11:00', 120)).toBe('11 AM–1 PM')
  })

  it('writes one line per kind, exactly as the mock', () => {
    expect(offeringPreview({ ...base, kind: 'private', repeat: 'once', priceCents: 9000, forLabel: 'Maya Chen' })).toEqual({
      heading: 'Maya will see',
      summary: 'Thu, Dec 3, 8–9 PM · Fremont Tennis Center · $90 for 60 min',
    })
    expect(offeringPreview({ ...base, kind: 'hitting', repeat: 'once', durationMinutes: 90, priceCents: 6000 }).summary).toBe(
      'Thu, Dec 3, 8–9:30 PM · Fremont Tennis Center · $60 for 90 min',
    )
    expect(offeringPreview({ ...base, repeat: 'once' }).summary).toBe(
      'Thu, Dec 3, 8–9 PM · Fremont Tennis Center · up to 6 players · $55 per player',
    )
  })

  it('ends a weekly line with the next three dates and the repeat', () => {
    expect(offeringPreview(base).summary).toBe(
      'Every Thursday, 8–9 PM · Fremont Tennis Center · up to 6 players · $55 per player. Next: Dec 3, Dec 10, Dec 17. Repeats until you stop it.',
    )
    expect(offeringPreview({ ...base, endDate: '2027-01-28' }).summary).toContain('Repeats until Thu, Jan 28.')
  })
})

describe('preview without a place yet', () => {
  it('skips the empty location instead of printing two separators', () => {
    const base: PreviewInput = { kind: 'group', title: 'Clinic', startDate: '2026-12-30', startTime: '18:00', durationMinutes: 60, repeat: 'weekly', repeatWeekdays: [4], repeatEveryWeeks: 1, endDate: '', capacity: 8, priceCents: 4000, free: false, where: '', timeZone: 'America/Los_Angeles', forLabel: null }
    expect(offeringPreview(base).summary).toBe('Every Thursday, 6–7 PM · up to 8 players · $40 per player. Next: Dec 31, Jan 7, Jan 14. Repeats until you stop it.')
    expect(offeringPreview({ ...base, repeat: 'once' }).summary).toBe('Wed, Dec 30, 6–7 PM · up to 8 players · $40 per player')
  })
})

describe('preview without a price yet', () => {
  it('leaves the price out, never saying Free', () => {
    const unset: PreviewInput = { ...base, priceCents: null }
    expect(offeringPreview(unset).summary).toBe('Every Thursday, 8–9 PM · Fremont Tennis Center · up to 6 players. Next: Dec 3, Dec 10, Dec 17. Repeats until you stop it.')
    expect(offeringPreview({ ...unset, repeat: 'once' }).summary).toBe('Thu, Dec 3, 8–9 PM · Fremont Tennis Center · up to 6 players')
    expect(offeringPreview({ ...unset, kind: 'private', repeat: 'once', forLabel: 'Maya Chen' }).summary).toBe('Thu, Dec 3, 8–9 PM · Fremont Tennis Center')
  })

  it('says Free only when the class is free', () => {
    expect(offeringPreview({ ...base, free: true }).summary).toBe('Every Thursday, 8–9 PM · Fremont Tennis Center · up to 6 players · Free. Next: Dec 3, Dec 10, Dec 17. Repeats until you stop it.')
    expect(offeringPreview({ ...base, kind: 'private', repeat: 'once', free: true, forLabel: 'Maya Chen' }).summary).toBe('Thu, Dec 3, 8–9 PM · Fremont Tennis Center · Free')
  })
})

describe('preview with several weekdays', () => {
  it('shortens and joins day names like the iPhone', () => {
    const base: PreviewInput = { kind: 'group', title: 'Clinic', startDate: '2026-12-30', startTime: '18:00', durationMinutes: 60, repeat: 'weekly', repeatWeekdays: [3, 4], repeatEveryWeeks: 1, endDate: '', capacity: 8, priceCents: 4000, free: false, where: '', timeZone: 'America/Los_Angeles', forLabel: null }
    expect(offeringPreview(base).summary).toMatch(/^Every Wed and Thu, 6–7 PM/)
    expect(offeringPreview({ ...base, repeatWeekdays: [1, 3, 5] }).summary).toMatch(/^Every Mon, Wed and Fri, 6–7 PM/)
    expect(offeringPreview({ ...base, repeatWeekdays: [3] }).summary).toMatch(/^Every Wednesday, 6–7 PM/)
  })
})
