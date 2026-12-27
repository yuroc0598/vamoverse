import { describe, expect, it } from 'vitest'
import type { ManagedSession } from '@/api/types.gen'
import { editBlockedOf, editDeltaOf, forNamesOf, matchCourtId, privatePriceLine, type EditFormState } from '@/app/(app)/sessions/[id]/edit/edit-input'

const session = (_over = {}) => ({
  startsAt: new Date('2026-11-30T16:00:00-08:00'), endsAt: new Date('2026-11-30T17:00:00-08:00'), timezone: 'America/Los_Angeles',
  priceCents: 4500, levelSystem: 'utr', levelMin: 6, levelMax: 8, ageMin: null, ageMax: null, capacity: 8,
  courtId: 'court_1', locationName: null, courtStatus: 'booked', courtConfirmation: 'X1', note: null, status: 'scheduled',
} as unknown as ManagedSession & Record<string, unknown>)

const form = (over: Partial<EditFormState> = {}): EditFormState => ({
  date: '2026-11-30', startTime: '16:00', durationMinutes: 60, priceDollars: '45',
  levelSystem: 'utr', levelMin: '6', levelMax: '8', ageMin: null, ageMax: null, capacity: 8,
  courtId: 'court_1', locationName: '', courtStatus: 'booked', courtConfirmation: 'X1', note: '',
  ...over,
})

describe('editDeltaOf (92)', () => {
  it('maps dollars to cents and drops a negative price', () => {
    expect(editDeltaOf(form({ priceDollars: '65' }), session()).update.priceCents).toBe(6500)
    expect(editDeltaOf(form({ priceDollars: '-5' }), session()).update).not.toHaveProperty('priceCents')
  })
  it('flags a new time or court as a move, nothing else', () => {
    expect(editDeltaOf(form(), session()).moved).toBeNull()
    expect(editDeltaOf(form({ priceDollars: '65', capacity: 10 }), session()).moved).toBeNull()
    expect(editDeltaOf(form({ startTime: '17:00' }), session()).moved).toEqual({ startTime: '17:00' })
    expect(editDeltaOf(form({ date: '2026-12-07' }), session()).moved).toEqual({ date: '2026-12-07' })
    expect(editDeltaOf(form({ courtId: 'court_2' }), session()).moved).toEqual({ courtId: 'court_2' })
  })
  it('clears the level when the guide is emptied', () => {
    const update = editDeltaOf(form({ levelSystem: '', levelMin: '', levelMax: '' }), session()).update
    expect(update.levelSystem).toBeNull()
    expect(update.levelMin).toBeNull()
  })
  it('matches a nameless court by name and sends nothing for it', () => {
    const courts = [{ id: 'court_f', name: 'Fremont Tennis Center' }]
    expect(matchCourtId(courts, 'Fremont Tennis Center')).toBe('court_f')
    expect(matchCourtId(courts, ' fremont tennis center ')).toBe('court_f')
    expect(matchCourtId(courts, 'Palo Alto Courts')).toBeNull()
    expect(matchCourtId(courts, null)).toBeNull()
    const base = { ...session(), courtId: 'court_f' }
    const same = editDeltaOf(form({ courtId: 'court_f' }), base, null)
    expect(same.update).not.toHaveProperty('courtId')
    expect(same.moved).toBeNull()
    const changed = editDeltaOf(form({ courtId: 'court_2' }), base, null)
    expect(changed.update.courtId).toBe('court_2')
    expect(changed.moved).toEqual({ courtId: 'court_2' })
  })
})

describe('forNamesOf + privatePriceLine (41)', () => {
  it('lists current players and locks a booked private price', () => {
    const roster = [
      { playerName: 'Maya Chen', status: 'confirmed' },
      { playerName: 'Noah Kim', status: 'cancelled' },
      { playerName: 'Leo Kim', status: 'requested' },
      { playerName: 'Ava Patel', status: 'waitlisted' },
    ]
    expect(forNamesOf(roster)).toEqual(['Maya Chen'])
    expect(privatePriceLine(9000, 'Maya')).toBe('Price $90. Maya booked at this price, so it stays.')
    expect(privatePriceLine(9000, null)).toBeNull()
  })
})

describe('editBlockedOf (190)', () => {
  it('blocks a session that is on or over', () => {
    const base = { status: 'scheduled', startsAt: new Date('2026-12-01T16:00:00-08:00'), endsAt: new Date('2026-12-01T17:00:00-08:00') }
    expect(editBlockedOf(base, new Date('2026-12-01T15:00:00-08:00'))).toBeNull()
    expect(editBlockedOf(base, new Date('2026-12-01T16:30:00-08:00'))).toBe('on')
    expect(editBlockedOf(base, new Date('2026-12-01T18:00:00-08:00'))).toBe('over')
    expect(editBlockedOf({ ...base, status: 'cancelled' }, new Date('2026-12-01T15:00:00-08:00'))).toBe('over')
  })
})
