import { describe, expect, it } from 'vitest'
import { cardLines, FIND_R4_COPY, type FindCard } from '@/lib/find-r4'

const slotBase = {
  lessonKind: 'private',
  occurrenceText: 'Wed, Dec 3 · 4:30–6 PM',
  rangeText: null,
  whenText: 'Wed, Dec 3 · 4:30–6 PM',
  availability: 'waitlist',
  spotsText: 'Full · waitlist',
  priceText: '$35',
  title: 'Private lesson',
  typeText: 'Private lesson · 1 player',
  providerName: 'Alex Rivera',
  needsOk: null,
  kidsOnly: false,
  booked: false,
} as FindCard

const groupBase = {
  lessonKind: 'group',
  occurrenceText: null,
  rangeText: null,
  whenText: 'Thu, Dec 3 · 4–5:30 PM',
  availability: 'open',
  spotsText: '2 spots left',
  priceText: '$35',
  title: 'Junior Development (10–14)',
  typeText: 'Group lesson · weekly',
  providerName: 'Alex Rivera',
  levelText: null,
  needsOk: null,
  kidsOnly: true,
  booked: false,
} as FindCard

describe('#59 booked replaces availability/spots', () => {
  it('slot: booked shows Booked, never waitlist text', () => {
    const lines = cardLines({ ...slotBase, booked: true })
    expect(lines.facts).toBe(`${FIND_R4_COPY.booked} · Wed, Dec 3 · 4:30–6 PM · $35`)
    expect(lines.facts).not.toContain('waitlist')
  })

  it('slot: unbooked waitlist row unchanged', () => {
    expect(cardLines(slotBase).facts).toBe('Full · waitlist · Wed, Dec 3 · 4:30–6 PM · $35')
  })

  it('group: booked shows Booked in extra, never spots text', () => {
    const lines = cardLines({ ...groupBase, booked: true })
    expect(lines.extra).toBe(`Alex Rivera · ${FIND_R4_COPY.booked} · $35`)
    expect(lines.extra).not.toContain('spots left')
  })

  it('group: unbooked row unchanged', () => {
    expect(cardLines(groupBase).extra).toBe('Alex Rivera · 2 spots left · $35')
  })

  it('CardLines shape preserved (no booked field)', () => {
    expect(cardLines({ ...slotBase, booked: true })).not.toHaveProperty('booked')
  })
})
