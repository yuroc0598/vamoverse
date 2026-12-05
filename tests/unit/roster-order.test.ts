import { describe, expect, it } from 'vitest'
import { orderRoster, rosterFact, type RosterEntry } from '@/lib/roster-order'

const entry = (name: string, nextAt: string | null, lastAt: string | null, status: RosterEntry['status'] = 'active', playerId = name.toLowerCase()): RosterEntry => ({ playerId, name, status, nextAt, lastAt })
const copy = { next: 'Next: {when}', last: 'Last lesson: {date}' }

describe('Students and Players order', () => {
  it('puts the earliest upcoming lesson first, then the most recent past lesson, with a stable name tie-break', () => {
    const ordered = orderRoster([
      entry('Zed', '2026-12-09T23:00:00Z', null),
      entry('Cal', null, '2026-12-02T20:00:00Z'),
      entry('Amy', '2026-12-07T23:00:00Z', '2026-11-20T20:00:00Z'),
      entry('Bea', null, '2026-11-28T20:00:00Z'),
      entry('Ben', '2026-12-07T23:00:00Z', null),
    ])
    expect(ordered.map((e) => e.name)).toEqual(['Amy', 'Ben', 'Zed', 'Cal', 'Bea'])
  })

  it('never counts a missing date as activity: people without any date come last, by name then id', () => {
    const ordered = orderRoster([entry('Dan', null, null), entry('Cal', null, '2026-12-02T20:00:00Z'), entry('Abe', null, null, 'active', 'b'), entry('Abe', null, null, 'active', 'a')])
    expect(ordered.map((e) => `${e.name}:${e.playerId}`)).toEqual(['Cal:cal', 'Abe:a', 'Abe:b', 'Dan:dan'])
  })

  it('treats an archived person as having no next lesson even if a date is present', () => {
    const ordered = orderRoster([entry('Old', '2026-12-05T20:00:00Z', '2026-11-01T20:00:00Z', 'archived'), entry('New', '2026-12-30T20:00:00Z', null)])
    expect(ordered.map((e) => e.name)).toEqual(['New', 'Old'])
    expect(rosterFact(ordered[1], 'America/Los_Angeles', copy)).toBe('Last lesson: Nov 1')
  })

  it('does not reorder its input', () => {
    const input = [entry('B', null, null), entry('A', '2026-12-05T20:00:00Z', null)]
    orderRoster(input)
    expect(input.map((e) => e.name)).toEqual(['B', 'A'])
  })
})

describe('Students and Players fact line', () => {
  it('reads Next with the weekday and time in the given zone', () => {
    expect(rosterFact(entry('A', '2026-12-08T00:00:00Z', null), 'America/Los_Angeles', copy)).toBe('Next: Mon 4:00 PM')
  })

  it('reads Last lesson with the date, and says nothing when there is no date', () => {
    expect(rosterFact(entry('A', null, '2026-11-12T18:30:00Z'), 'America/Los_Angeles', copy)).toBe('Last lesson: Nov 12')
    expect(rosterFact(entry('A', null, null), 'America/Los_Angeles', copy)).toBeNull()
  })
})
