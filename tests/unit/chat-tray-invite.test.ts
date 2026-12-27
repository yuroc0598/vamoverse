import { describe, expect, it } from 'vitest'
import { trayInviteConfirm } from '@/components/chat/composer-tray'

const target = { key: 'k', title: 'Doubles Clinic', detail: 'Sat, Dec 26 · 6 PM', place: 'Central Park Courts', priceText: '$40', whenText: 'Sat, Dec 26 · 6–7 PM', target: { offeringId: 'off_1' } }

describe('tray invite confirmation (89)', () => {
  it('names the people, class, date, price and payer', () => {
    const c = trayInviteConfirm([{ name: 'Maya Lopez', payerFirstName: 'Maya' }], target)
    expect(c.names).toBe('Maya')
    expect(c.classTitle).toBe('Doubles Clinic')
    expect(c.whenLine).toBe('Sat, Dec 26 · 6–7 PM')
    expect(c.placePrice).toBe('Central Park Courts · $40')
    expect(c.paysLine).toBe('Maya accepts and pays.')
    expect(c.multi).toBe(false)
  })

  it('joins names and payers, prices each', () => {
    const c = trayInviteConfirm([{ name: 'Noah Kim', payerFirstName: 'Dave' }, { name: 'Leo Kim', payerFirstName: 'Dave' }], target)
    expect(c.names).toBe('Noah and Leo')
    expect(c.placePrice).toBe('Central Park Courts · $40 each')
    expect(c.paysLine).toBe('Dave accepts and pays.')
    expect(c.multi).toBe(true)
  })
})
