import { describe, expect, it } from 'vitest'
import { birthYears, duplicateKidName, juniorOpenRequests, kidAgeOf, kidFirstNameOf, kidLevelText, kidRowText, kidYearOf } from '@/app/(app)/settings/family/kid-values'

describe('parental controls values', () => {
  it('lists birth years for ages 1 to 17, newest first', () => {
    const now = new Date('2026-12-24T00:00:00Z')
    expect(birthYears(now)).toHaveLength(17)
    expect(birthYears(now)[0]).toBe(2025)
    expect(birthYears(now).at(-1)).toBe(2009)
  })

  it('reads the year from an exact birth date first, then the birth year', () => {
    expect(kidYearOf({ birthDate: '2016-03-01', birthYear: null })).toBe(2016)
    expect(kidYearOf({ birthDate: null, birthYear: 2016 })).toBe(2016)
    expect(kidYearOf({ birthDate: null, birthYear: null })).toBe(null)
  })

  it('counts age as the difference of the years', () => {
    expect(kidAgeOf(2016, new Date('2026-11-30T00:00:00Z'))).toBe(10)
    expect(kidAgeOf(null)).toBe(null)
  })

  it('shows the tier, else the first rating, else Beginner', () => {
    const blank = { tier: null, utrSingles: null, ntrp: null, wtn: null }
    expect(kidLevelText({ ...blank, tier: 'green_ball' })).toBe('Green ball')
    expect(kidLevelText({ ...blank, utrSingles: 4.5 })).toBe('UTR 4.5')
    expect(kidLevelText({ ...blank, ntrp: 3.5 })).toBe('NTRP 3.5')
    expect(kidLevelText({ ...blank, wtn: 22 })).toBe('WTN 22')
    expect(kidLevelText(blank)).toBe('Beginner')
  })

  it('writes the list row as age and level', () => {
    expect(kidRowText({ birthDate: null, birthYear: 2016, tier: null, utrSingles: null, ntrp: null, wtn: null }, new Date('2026-12-24T00:00:00Z'))).toBe('10 · Beginner')
    expect(kidRowText({ birthDate: '2013-05-02', birthYear: null, tier: null, utrSingles: 4.5, ntrp: null, wtn: null }, new Date('2026-12-24T00:00:00Z'))).toBe('13 · UTR 4.5')
  })

  it('takes the first word as the first name', () => {
    expect(kidFirstNameOf('Noah Kim')).toBe('Noah')
    expect(kidFirstNameOf('  Taylor  ')).toBe('Taylor')
  })

  it('spots an exact and a first-name duplicate, ignoring the edited child', () => {
    const kids = [{ id: 'a', displayName: 'Noah Kim' }, { id: 'b', displayName: 'Leo Kim' }]
    expect(duplicateKidName('Noah Kim', kids)).toBe('exact')
    expect(duplicateKidName('noah kim', kids)).toBe('exact')
    expect(duplicateKidName('Noah', kids)).toBe('first')
    expect(duplicateKidName('Taylor', kids)).toBe(null)
    expect(duplicateKidName('', kids)).toBe(null)
    expect(duplicateKidName('Noah Kim', kids, 'a')).toBe(null)
    expect(duplicateKidName('Noah Park', kids, 'a')).toBe(null)
  })

  it('collects open requests from either field', () => {
    const one = { coachName: 'Alex Rivera', providerId: 'p1' }
    expect(juniorOpenRequests({} as never)).toEqual([])
    expect(juniorOpenRequests({ openRequest: one } as never)).toEqual([one])
    expect(juniorOpenRequests({ openRequest: null } as never)).toEqual([])
    expect(juniorOpenRequests({ openRequests: [one, one] } as never)).toEqual([one, one])
  })
})
