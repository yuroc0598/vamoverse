import { describe, expect, it } from 'vitest'
import { TYPE_OPTIONS, typeMatch, type CalendarTypeKey } from '@/lib/calendar-scope'
import type { ScopeItem } from '@/lib/calendar-scope'

const item = (kind: ScopeItem['kind'], kindDetail?: string | null, priceCents?: number | null): ScopeItem => ({
  id: `${kind}-${kindDetail ?? 'x'}-${priceCents ?? 'x'}`, kind, date: '2026-12-06',
  startsAt: '2026-12-06T22:00:00.000Z', endsAt: '2026-12-06T23:00:00.000Z',
  title: 'T', place: null, who: null, zoneNote: null, pay: null,
  kindDetail: kindDetail ?? null, priceCents: priceCents ?? null,
  status: null, clash: null, path: '/b/1', whose: { key: 'me', label: 'I play', color: 1 },
})

describe('calendar type filter (item 5)', () => {
  it('all passes everything', () => {
    expect(typeMatch(item('camp'), 'all')).toBe(true)
  })
  it('private matches kindDetail only', () => {
    expect(typeMatch(item('lesson', 'private'), 'private')).toBe(true)
    expect(typeMatch(item('lesson', 'group'), 'private')).toBe(false)
    expect(typeMatch(item('lesson'), 'private')).toBe(false)
  })
  it('group matches kind', () => {
    expect(typeMatch(item('group'), 'group')).toBe(true)
    expect(typeMatch(item('lesson', 'group'), 'group')).toBe(false)
  })
  it('hitting needs a positive price', () => {
    expect(typeMatch(item('hitting', null, 9000), 'hitting')).toBe(true)
    expect(typeMatch(item('hitting', null, 0), 'hitting')).toBe(false)
    expect(typeMatch(item('hitting'), 'hitting')).toBe(false)
    expect(typeMatch(item('lesson', null, 9000), 'hitting')).toBe(false)
  })
  it('camp and tournament match kind', () => {
    expect(typeMatch(item('camp'), 'camp')).toBe(true)
    expect(typeMatch(item('tournament'), 'tournament')).toBe(true)
    expect(typeMatch(item('camp'), 'tournament')).toBe(false)
  })
  it('menu carries the six locked labels', () => {
    expect(TYPE_OPTIONS.map((o) => o.key)).toEqual(['all', 'private', 'group', 'hitting', 'camp', 'tournament'])
    expect(Object.fromEntries(TYPE_OPTIONS.map((o) => [o.key, o.label]))).toMatchObject({
      all: 'All types', private: 'Private lessons', group: 'Group lessons',
      hitting: 'Paid hitting', camp: 'Camps', tournament: 'Tournaments',
    })
    const shorts = Object.fromEntries(TYPE_OPTIONS.map((o) => [o.key, o.short])) as Record<CalendarTypeKey, string>
    expect([shorts.private, shorts.group, shorts.hitting, shorts.camp, shorts.tournament]).toEqual(['Private', 'Group', 'Hitting', 'Camps', 'Tournaments'])
  })
})
