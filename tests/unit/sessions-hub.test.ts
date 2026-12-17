import { describe, expect, it } from 'vitest'
import { hubCurrent, hubWhenLine, sessionRow, type HubSession } from '@/lib/sessions-hub'

const S = (id: string, start: string, end: string, seatsTaken = 1): HubSession => ({ id, startsAt: `${start}:00Z`, endsAt: `${end}:00Z`, seatsTaken, timezone: 'America/Los_Angeles' })

describe('sessions hub rows (build 81)', () => {
  it('marks current vs past by session end', () => {
    const now = Date.parse('2026-12-16T08:00:00Z')
    expect(hubCurrent('2026-12-18T18:00:00Z', now)).toBe(true)
    expect(hubCurrent('2026-12-14T03:00:00Z', now)).toBe(false)
  })

  it('formats Next and past lines like the mock', () => {
    expect(hubWhenLine('2026-12-18T17:00:00Z', '2026-12-18T18:00:00Z', 'America/Los_Angeles', true)).toBe('Next: Fri, Dec 18 · 9–10 AM')
    expect(hubWhenLine('2026-12-15T00:00:00Z', '2026-12-15T01:00:00Z', 'America/Los_Angeles', false)).toBe('Mon, Dec 14 · 4–5 PM')
  })

  it('one row per session carries a preformatted income trail, never raw amounts', () => {
    const row = sessionRow('offer', 'offer:s1', 'Alex Rivera', 'hitting', S('s1', '2026-12-18T17:00', '2026-12-18T18:00'), '$50', null, Date.parse('2026-12-16T08:00:00Z'))
    expect(row).toMatchObject({ side: 'offer', person: 'Alex Rivera', kindLabel: 'Paid hitting', trail: '$50', sessionId: 's1', bookingId: null, current: true })
    expect(row.when).toContain('Next:')
    expect(row).not.toHaveProperty('earnCents')
    expect(row).not.toHaveProperty('priceCents')
    expect(row).not.toHaveProperty('amountCents')
  })

  it('play rows key by booking with no trail', () => {
    const row = sessionRow('play', 'play:b1', 'Sam Okafor', 'hitting', S('s-b1', '2026-12-18T22:00', '2026-12-18T23:00'), null, 'b1', Date.parse('2026-12-16T08:00:00Z'))
    expect(row).toMatchObject({ side: 'play', person: 'Sam Okafor', kindLabel: 'Paid hitting', trail: null, bookingId: 'b1' })
  })
})
