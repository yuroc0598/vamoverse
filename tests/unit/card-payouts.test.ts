import { describe, expect, it } from 'vitest'
import { cardPayoutsView } from '@/lib/card-payouts'

describe('card payouts (108)', () => {
  it('shows the bank account only when payouts are connected and the server sent digits', () => {
    expect(cardPayoutsView({ chargesEnabled: true, payoutsEnabled: true, bankLast4: '4821', bankName: 'Bank' })).toEqual({ connected: true, last4: '4821' })
    expect(cardPayoutsView({ chargesEnabled: true, payoutsEnabled: true, bankLast4: null, bankName: null }).last4).toBeNull()
  })

  it('is not connected when charges or payouts are off', () => {
    expect(cardPayoutsView({ chargesEnabled: true, payoutsEnabled: false, bankLast4: '4821', bankName: 'Bank' })).toEqual({ connected: false, last4: null })
    expect(cardPayoutsView({ chargesEnabled: false, payoutsEnabled: false, bankLast4: null, bankName: null })).toEqual({ connected: false, last4: null })
  })
})
