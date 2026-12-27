import { describe, expect, it } from 'vitest'
import { adminsFirst, classMembersHeading } from '@/app/(app)/messages/[id]/info/page'

describe('class members heading (308)', () => {
  it('counts families in a juniors class, players otherwise', () => {
    expect(classMembersHeading(true, 5, 7, 'Alex')).toBe('5 families + Alex')
    expect(classMembersHeading(true, 1, 1, 'Alex')).toBe('1 family + Alex')
    expect(classMembersHeading(false, 0, 6, 'Alex')).toBe('6 players + Alex')
    expect(classMembersHeading(false, 0, 1, 'Alex')).toBe('1 player + Alex')
  })

  it('lists the admin first, keeping the rest stable (20)', () => {
    const ms = [{ n: 'Dave' }, { n: 'Alex' }, { n: 'Maya' }]
    expect(adminsFirst(ms, (m) => m.n === 'Alex').map((m) => m.n)).toEqual(['Alex', 'Dave', 'Maya'])
    expect(adminsFirst(ms, () => false).map((m) => m.n)).toEqual(['Dave', 'Alex', 'Maya'])
  })
})
