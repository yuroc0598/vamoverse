import { describe, expect, it } from 'vitest'
import { billMessageTarget } from '@/lib/payment-details'

describe('billMessageTarget', () => {
  it('prefers the row messageRef on both sides', () => {
    expect(billMessageTarget({ messageRef: 'm1', receive: true, coachTarget: { playerId: 'p' }, providerId: 'c' })).toEqual({ messageRef: 'm1' })
    expect(billMessageTarget({ messageRef: 'm1', receive: false, coachTarget: { playerId: 'p' }, providerId: 'c' })).toEqual({ messageRef: 'm1' })
  })
  it('sends the coach to the player on a lesson', () => {
    expect(billMessageTarget({ receive: true, coachTarget: { playerId: 'ply_1' }, providerId: 'pro_1' })).toEqual({ playerId: 'ply_1' })
  })
  it('sends the family to the coach on a lesson', () => {
    expect(billMessageTarget({ receive: false, coachTarget: { playerId: 'ply_1' }, providerId: 'pro_1' })).toEqual({ providerId: 'pro_1' })
  })
  it('sends the coach to the sign-up on a camp', () => {
    expect(billMessageTarget({ receive: true, coachTarget: { registrationId: 'reg_1' } })).toEqual({ registrationId: 'reg_1' })
  })
  it('hides Message for the family on a camp without a messageRef', () => {
    expect(billMessageTarget({ receive: false, coachTarget: { registrationId: 'reg_1' } })).toBeNull()
  })
  it('sends the family to the sign-up chat on a camp with a messageRef', () => {
    expect(billMessageTarget({ messageRef: 'm2', receive: false, coachTarget: { registrationId: 'reg_1' } })).toEqual({ messageRef: 'm2' })
  })
  it('keeps order rows on the messageRef only', () => {
    expect(billMessageTarget({ messageRef: 'm3', receive: true })).toEqual({ messageRef: 'm3' })
    expect(billMessageTarget({ receive: true })).toBeNull()
    expect(billMessageTarget({ receive: false })).toBeNull()
  })
})
