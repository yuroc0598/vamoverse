import { describe, expect, it } from 'vitest'
import { processingFeeCents } from '@/lib/fees'
import { formatMoney } from '@/lib/format'
import { cancellationTerms, type Booking } from '@/server/modules/bookings/engine'
import type { SessionView } from '@/server/modules/schedule/sessions'

const soon = () => new Date(Date.now() + 5 * 3_600_000).toISOString()
const session = (lateCancelFeePct: number) => ({ startsAt: soon(), cancelWindowHours: 24, lateCancelFeePct, providerName: 'Alex Rivera', timezone: 'America/Los_Angeles' }) as unknown as SessionView
const booking = (paymentStatus: string, payMethod = 'card') => ({ status: 'confirmed', paymentStatus, payMethod, priceCents: 6000, feeShareCents: null, movedByCoach: false }) as unknown as Booking
const fee = processingFeeCents(6000)
const paid = formatMoney(6000 + fee)

describe('a late cancel says exactly what comes back', () => {
  it('no fee: everything comes back, card fee included', () => {
    const t = cancellationTerms(booking('paid'), session(0), { byProvider: false })
    expect(t.rule).toBe(`It’s less than 24 hours away, but Alex doesn’t charge for that. You get ${paid} back.`)
    expect(t.refundCents).toBe(6000)
  })

  it('a partial fee: the rest comes back and the card fee is kept', () => {
    const t = cancellationTerms(booking('paid'), session(50), { byProvider: false })
    expect(t.rule).toBe(`It’s less than 24 hours away. Alex charges $30 for that. You get $30 back of ${paid}; the ${formatMoney(fee)} card fee is kept.`)
    expect(t.refundCents).toBe(3000)
  })

  it('the whole price as the fee: nothing comes back', () => {
    const t = cancellationTerms(booking('paid'), session(100), { byProvider: false })
    expect(t.rule).toBe(`It’s less than 24 hours away. Alex charges $60 for that. Nothing comes back of the ${paid} you paid.`)
    expect(t.refundCents).toBe(0)
  })

  it('paid by Venmo: Alex sends the rest back', () => {
    const t = cancellationTerms(booking('paid_external', 'venmo'), session(50), { byProvider: false })
    expect(t.rule).toBe('It’s less than 24 hours away. Alex charges $30 for that. Alex sends you $30 back of $60.')
    expect(t.outsideBackCents).toBe(3000)
  })

  it('the coach cancelling sees that everything goes back', () => {
    expect(cancellationTerms(booking('paid'), session(50), { byProvider: true }).rule).toBe('They get everything back.')
    expect(cancellationTerms(booking('paid'), session(50), { byProvider: true }).refundCents).toBe(6000)
  })
})
