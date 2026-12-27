import { describe, expect, it } from 'vitest'
import { takeoffJoin, takeoffToldText, type TakeoffDay } from '@/lib/takeoff-text'

const day = (way: string, total: number, extra: Record<string, unknown> = {}): TakeoffDay => ({
  dayId: 'd1', dayLabel: 'Mon, Dec 21', shareCents: 7500, refundedCents: 0,
  back: { totalCents: total, lines: [{ way, method: null, priceCents: 7500, cardFeeCents: 0, lessons: 0, ...extra } as never] },
})

describe('takeoff told text', () => {
  it('renders one day in every way', () => {
    expect(takeoffToldText('Dave', [day('off_bill', 7500)])).toBe('Dave is told, and $75 comes off the open bill.')
    expect(takeoffToldText('Dave', [day('card', 7732, { cardFeeCents: 232 })])).toBe('Dave is told, and $77.32 goes back to the card ($75 + $2.32 card fee).')
    expect(takeoffToldText('Dave', [day('coach_sends', 7500, { method: 'venmo' })])).toBe('Dave is told. You send $75 back by Venmo.')
    expect(takeoffToldText('Dave', [day('if_arrived', 7500, { priceCents: 30000 })])).toBe('Dave is told. Reported $300. If it arrived, you send $75 back.')
    expect(takeoffToldText('Dave', [day('prepaid', 0, { lessons: 1 })])).toBe('Dave is told, and 1 prepaid lesson goes back.')
    expect(takeoffToldText('Dave', [day('not_charged', 0)])).toBe("Dave is told, and the card isn't charged.")
    expect(takeoffToldText('Dave', [day('nothing', 0)])).toBe("Dave is told. Hadn't paid. Nothing goes back.")
  })
  it('adds several days up by way', () => {
    expect(takeoffToldText('Dave', [day('off_bill', 7500), day('off_bill', 7500)])).toBe('Dave is told, and $150 comes off the open bill.')
    expect(takeoffToldText('Dave', [day('off_bill', 7500), day('card', 7732, { cardFeeCents: 232 })])).toBe(
      'Dave is told. $75 comes off the open bill. $77.32 goes back to the card ($75 + $2.32 card fee).'
    )
  })
  it('joins names', () => {
    expect(takeoffJoin(['Noah'])).toBe('Noah')
    expect(takeoffJoin(['Noah', 'Leo'])).toBe('Noah and Leo')
  })
})
