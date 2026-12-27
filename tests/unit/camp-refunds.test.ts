import { describe, expect, it } from 'vitest'
import { refundToldText, signupListSubtitle } from '@/lib/camp-refunds'

describe('sign-ups and exports (149)', () => {
  it('counts campers with the days', () => {
    expect(signupListSubtitle(8, 'Dec 21 and Dec 23', 'camp')).toBe('8 campers · Dec 21 and Dec 23')
    expect(signupListSubtitle(1, 'Dec 21', 'camp')).toBe('1 camper · Dec 21')
    expect(signupListSubtitle(0, null, 'camp')).toBe('0 campers')
    expect(signupListSubtitle(4, 'Dec 12', 'match')).toBe('4 players · Dec 12')
  })

  it('tells who was told by first name', () => {
    expect(refundToldText('Dave Kim')).toBe('Dave is told.')
  })
})
