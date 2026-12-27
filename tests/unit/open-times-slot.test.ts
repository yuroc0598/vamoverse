import { describe, expect, it } from 'vitest'
import type { OpenSlot, OpenTimes } from '@/api/types.gen'
import { createSlotRace, findSlot, sameSlot, slotForPlayer, slotPlayerFor } from '@/lib/open-times'

function slot(over: Partial<OpenSlot> = {}): OpenSlot {
  return {
    startsAt: new Date('2026-12-28T18:00:00.000Z'),
    endsAt: new Date('2026-12-28T19:00:00.000Z'),
    courtId: 'court_1',
    courtName: 'Court 1',
    priceCents: 9000,
    priceText: '$90',
    slotToken: 'tok_adult',
    ...over,
  } as OpenSlot
}

function open(slots: OpenSlot[][]): OpenTimes {
  return { days: slots.map((daySlots, i) => ({ date: `2026-12-2${8 + i}`, slots: daySlots })) } as OpenTimes
}

describe('slot player', () => {
  it('asks with the picked junior, and plain for himself or nobody', () => {
    expect(slotPlayerFor('ply_noah', 'ply_dad')).toBe('ply_noah')
    expect(slotPlayerFor('ply_dad', 'ply_dad')).toBe(null)
    expect(slotPlayerFor(null, 'ply_dad')).toBe(null)
    expect(slotPlayerFor('ply_noah', null)).toBe('ply_noah')
  })
})

describe('find slot', () => {
  it('finds the same start, end and court with the junior price', () => {
    const adult = slot()
    const junior = slot({ priceCents: 7000, priceText: '$70', slotToken: 'tok_noah' })
    const hit = findSlot(open([[slot({ startsAt: new Date('2026-12-28T17:00:00.000Z'), endsAt: new Date('2026-12-28T18:00:00.000Z') }), junior]]), adult)
    expect(hit?.slotToken).toBe('tok_noah')
    expect(hit?.priceCents).toBe(7000)
  })

  it('matches across days and without a junior price', () => {
    const adult = slot()
    const same = slot({ slotToken: 'tok_plain' })
    expect(findSlot(open([[], [same]]), adult)?.slotToken).toBe('tok_plain')
  })

  it('misses on another court or another time', () => {
    const adult = slot()
    expect(findSlot(open([[slot({ courtId: 'court_2', courtName: 'Court 2' })]]), adult)).toBe(null)
    expect(findSlot(open([[slot({ startsAt: new Date('2026-12-28T19:00:00.000Z'), endsAt: new Date('2026-12-28T20:00:00.000Z') })]]), adult)).toBe(null)
    expect(findSlot(open([[]]), adult)).toBe(null)
  })

  it('compares courts by id, then name', () => {
    expect(sameSlot(slot(), slot({ courtName: 'Center Court' }))).toBe(true)
    expect(sameSlot(slot({ courtId: null, courtName: null }), slot({ courtId: null, courtName: null }))).toBe(true)
    expect(sameSlot(slot({ courtId: null, courtName: 'A' }), slot({ courtId: null, courtName: 'B' }))).toBe(false)
  })
})

describe('a child the coach can’t take', () => {
  it('keeps the tapped time, so the server says why, and calls it taken only when other times are there', () => {
    const adult = slot()
    const none = { ...open([[], []]), canBook: { ok: false, reason: 'unavailable' } } as OpenTimes
    const others = { ...open([[slot({ startsAt: new Date('2026-12-28T19:00:00.000Z'), endsAt: new Date('2026-12-28T20:00:00.000Z') })]]), canBook: { ok: true, reason: null } } as OpenTimes
    expect(slotForPlayer(none, adult)).toBe(adult)
    expect(slotForPlayer(others, adult)).toBe(null)
  })
})

describe('slot race', () => {
  it('drops an older answer once a newer pick started', () => {
    const race = createSlotRace()
    const first = race.start()
    expect(race.isCurrent(first)).toBe(true)
    const second = race.start()
    expect(race.isCurrent(first)).toBe(false)
    expect(race.isCurrent(second)).toBe(true)
  })
})
