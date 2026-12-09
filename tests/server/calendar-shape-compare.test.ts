import { describe, expect, it } from 'vitest'
import { CALENDAR_FIXTURE_SHAPE, MONEY_CHILD_SHAPE, RICH_FIXTURE_SHAPE, sameShape } from '../../scripts/calendar-fixture'

const shuffled = <T extends Record<string, number>>(titles: T): T =>
  Object.fromEntries(Object.entries(titles).reverse()) as T

describe('sameShape ignores title order (DB collation differs across engines)', () => {
  it('treats en_US-ordered, C-ordered and JS-sorted title maps as the same shape', () => {
    expect(sameShape(RICH_FIXTURE_SHAPE, { ...RICH_FIXTURE_SHAPE, sessionsByTitle: shuffled(RICH_FIXTURE_SHAPE.sessionsByTitle) })).toBe(true)
    expect(sameShape(CALENDAR_FIXTURE_SHAPE, { ...CALENDAR_FIXTURE_SHAPE, sessionsByTitle: shuffled(CALENDAR_FIXTURE_SHAPE.sessionsByTitle) })).toBe(true)
    expect(sameShape(MONEY_CHILD_SHAPE, { ...MONEY_CHILD_SHAPE, sessionsByTitle: shuffled(MONEY_CHILD_SHAPE.sessionsByTitle) })).toBe(true)
  })

  it('still refuses on a changed count, a missing title or an extra title', () => {
    expect(sameShape(RICH_FIXTURE_SHAPE, { ...RICH_FIXTURE_SHAPE, sessions: RICH_FIXTURE_SHAPE.sessions + 1 })).toBe(false)
    const { ['Cardio Tennis']: _drop, ...fewer } = RICH_FIXTURE_SHAPE.sessionsByTitle
    expect(sameShape(RICH_FIXTURE_SHAPE, { ...RICH_FIXTURE_SHAPE, sessionsByTitle: fewer })).toBe(false)
    expect(sameShape(RICH_FIXTURE_SHAPE, { ...RICH_FIXTURE_SHAPE, sessionsByTitle: { ...RICH_FIXTURE_SHAPE.sessionsByTitle, 'Extra session': 1 } })).toBe(false)
  })
})
