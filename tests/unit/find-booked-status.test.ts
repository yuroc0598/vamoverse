import { describe, expect, it } from 'vitest'
import { sessionRow, visibleSessions, type FindCard } from '@/lib/find-r4'

const slotBase = {
  kind: 'session',
  lessonKind: 'private',
  occurrenceText: null,
  rangeText: null,
  whenText: 'Wed, Dec 3 · 4:30–6 PM',
  availability: 'open',
  spotsText: '1 spot left',
  priceText: '$35',
  title: 'Private lesson',
  typeText: 'Private lesson · 1 player',
  providerName: 'Alex Rivera',
  levelText: null,
  needsOk: null,
  kidsOnly: false,
  booked: false,
  enrolled: [],
  target: { kind: 'session', id: 'ses_1' },
  startsAt: new Date('2026-12-03T16:30:00-08:00'),
  endsAt: new Date('2026-12-03T18:00:00-08:00'),
  timezone: 'America/Los_Angeles',
  recurrence: null,
} as unknown as FindCard

const groupBase = {
  kind: 'session',
  lessonKind: 'group',
  occurrenceText: null,
  rangeText: 'Thu, Dec 3 · 4–5:30 PM',
  whenText: 'Thu, Dec 3 · 4–5:30 PM',
  availability: 'open',
  spotsText: '2 spots left',
  priceText: '$35',
  title: 'Junior Development (10–14)',
  typeText: 'Group lesson · weekly · up to 6 players',
  providerName: 'Alex Rivera',
  levelText: null,
  needsOk: null,
  kidsOnly: false,
  booked: false,
  enrolled: [],
  target: { kind: 'session', id: 'ses_2' },
  startsAt: new Date('2026-12-03T16:00:00-08:00'),
  endsAt: new Date('2026-12-03T17:30:00-08:00'),
  timezone: 'America/Los_Angeles',
  recurrence: 'Thu 4 PM',
} as unknown as FindCard

describe('booked and full states on the right of the row', () => {
  it('a booked slot reads You’re booked at row level and leaves the list', () => {
    expect(sessionRow({ ...slotBase, booked: true }).status).toBe('You’re booked')
    expect(visibleSessions([slotBase, { ...slotBase, booked: true }])).toEqual([slotBase])
  })

  it('an open slot reads Available with its own date, never the spots', () => {
    expect(sessionRow(slotBase)).toMatchObject({ status: 'Available', lines: ['Private lesson · 1 player', 'Thu, Dec 3 · $35'] })
  })

  it('a booked group names the enrolled child, else You’re booked, and stays in the list', () => {
    expect(sessionRow({ ...groupBase, booked: true, enrolled: [{ playerId: 'ply_noah', name: 'Noah Kim' }] }, ['ply_noah']).status).toBe('Noah is in')
    expect(sessionRow({ ...groupBase, booked: true }).status).toBe('You’re booked')
    expect(visibleSessions([{ ...groupBase, booked: true }])).toHaveLength(1)
  })

  it('a full row reads Full, never the waitlist text', () => {
    expect(sessionRow({ ...groupBase, availability: 'waitlist', spotsText: 'Full · waitlist' }).status).toBe('Full')
    expect(sessionRow({ ...slotBase, availability: 'waitlist', spotsText: 'Full · waitlist' }).status).toBe('Full')
  })

  it('an open group keeps its spots', () => {
    expect(sessionRow(groupBase).status).toBe('2 spots left')
  })
})
