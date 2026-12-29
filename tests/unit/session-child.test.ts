import { describe, expect, it } from 'vitest'
import { childBookedLabel, mineOpenedLabel, spotOpenedLabel } from '@/lib/session-child'

describe('childBookedLabel builds the pill text only from a named mineChild', () => {
  it('builds "Leo booked" from a non-blank first name', () => {
    expect(childBookedLabel({ firstName: 'Leo' })).toBe('Leo booked')
    expect(childBookedLabel({ firstName: '  Leo  ' })).toBe('Leo booked')
  })

  it('returns nothing for anything that is not a named child, so the generic pill stays', () => {
    for (const value of [null, undefined, {}, [], 'Leo', 7, true, { firstName: '' }, { firstName: '   ' }, { firstName: 5 }, { firstName: null }, { name: 'Leo' }, { firstname: 'Leo' }, { firstName: ['Leo'] }]) {
      expect(childBookedLabel(value), JSON.stringify(value)).toBeNull()
    }
  })

  it('inserts the name literally in one pass', () => {
    expect(childBookedLabel({ firstName: '$&' })).toBe('$& booked')
    expect(childBookedLabel({ firstName: '{name}' })).toBe('{name} booked')
    expect(childBookedLabel({ firstName: 'A$1B' })).toBe('A$1B booked')
  })
})

describe('a spot that opened', () => {
  it('names the children, or you', () => {
    expect(spotOpenedLabel([])).toBe('A spot opened for you')
    expect(spotOpenedLabel(['Noah'])).toBe('A spot opened for Noah')
    expect(spotOpenedLabel(['Noah', 'Leo', 'Mia', 'Leo'])).toBe('A spot opened for Noah, Leo and Mia')
    expect(spotOpenedLabel(['$&'])).toBe('A spot opened for $&')
  })

  it('is said for an offered place only', () => {
    expect(mineOpenedLabel({ mine: 'offered', mineChild: { firstName: 'Noah' } })).toBe('A spot opened for Noah')
    expect(mineOpenedLabel({ mine: 'offered', mineChild: null })).toBe('A spot opened for you')
    for (const mine of ['booked', 'invited', 'waitlisted', 'requested', null]) expect(mineOpenedLabel({ mine, mineChild: { firstName: 'Noah' } })).toBeNull()
  })
})
