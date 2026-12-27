import { describe, expect, it } from 'vitest'
import { campSignupCancelSentence } from '@/lib/pay-quote'

const FIRST = new Date('2026-12-21T09:00:00-08:00')
const base = { firstStart: FIRST, fullRefundDaysBefore: 7, lateRefundPct: 50, timeZone: 'America/Los_Angeles', priceCents: 30000, coachFirst: 'Alex', cardFeeCents: 0, waitlist: false as const }

describe('camp signup cancel rule', () => {
  it('names the rule with dollars once a way is picked', () => {
    expect(campSignupCancelSentence({ ...base, method: 'card' })).toBe('Your card is charged now. Free to cancel until Mon, Dec 14 at 9 AM. After that, half the price comes back: $150, without the card fee. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(campSignupCancelSentence({ ...base, method: 'venmo' })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
  })

  it('reads the neutral rule with dollars before a way is picked, relative without a family', () => {
    expect(campSignupCancelSentence({ ...base, method: null })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that the late fee is $150, half the price.')
    expect(campSignupCancelSentence({ ...base, method: null, priceCents: 0 })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that the late fee is half the price.')
  })

  it('reads Nothing, Full price, and no rule', () => {
    expect(campSignupCancelSentence({ ...base, method: null, lateRefundPct: 100 })).toBe('Free to cancel until Mon, Dec 21 at 9 AM.')
    expect(campSignupCancelSentence({ ...base, method: null, lateRefundPct: 0 })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. If you cancel later, nothing comes back.')
    expect(campSignupCancelSentence({ ...base, method: null, firstStart: null })).toBe(null)
  })

  it('stays neutral on the waitlist, where nothing is charged', () => {
    expect(campSignupCancelSentence({ ...base, method: 'card', waitlist: true })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that the late fee is $150, half the price.')
  })

  it('says that free cancelling has ended in the last week, and nowhere promises it again', () => {
    const late = { ...base, now: new Date('2026-12-15T09:00:00-08:00') }
    expect(campSignupCancelSentence({ ...late, method: 'card' })).toBe('Your card is charged now. Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, half the price comes back: $150, without the card fee. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(campSignupCancelSentence({ ...late, method: 'venmo' })).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(campSignupCancelSentence({ ...late, method: 'cash' })).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, you still owe $150. From Mon, Dec 21 at 9 AM, when the camp starts, you owe all of it.')
    expect(campSignupCancelSentence({ ...late, method: null })).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, the late fee is $150, half the price.')
    expect(campSignupCancelSentence({ ...late, method: null, priceCents: 0 })).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, the late fee is half the price.')
    expect(campSignupCancelSentence({ ...late, method: 'venmo', lateRefundPct: 0 })).toBe('Free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(campSignupCancelSentence({ ...late, method: 'card', lateRefundPct: 25 })).toContain('25% of the price comes back: $75, without the card fee.')
  })

  it('keeps the promise until its very last minute, and for a camp whose late fee is nothing', () => {
    expect(campSignupCancelSentence({ ...base, method: 'venmo', now: new Date('2026-12-14T09:00:00-08:00') })).toContain('Free to cancel until Mon, Dec 14 at 9 AM.')
    expect(campSignupCancelSentence({ ...base, method: 'venmo', now: new Date('2026-12-14T09:00:01-08:00') })).toContain('Free cancelling ended Mon, Dec 14 at 9 AM.')
    expect(campSignupCancelSentence({ ...base, method: null, lateRefundPct: 100, now: new Date('2026-12-20T09:00:00-08:00') })).toBe('Free to cancel until Mon, Dec 21 at 9 AM.')
  })
})

describe('somebody let in while the camp is running', () => {
  const running = { ...base, underway: true, now: new Date('2026-12-21T13:00:00-08:00') }

  it('says what cancelling costs now, also before a way is picked', () => {
    expect(campSignupCancelSentence({ ...running, method: null })).toBe('The first day has started. If you cancel, the late fee is $300, the full price.')
    expect(campSignupCancelSentence({ ...running, method: 'card' })).toBe('Your card is charged now. The first day has started. If you cancel, nothing comes back.')
    expect(campSignupCancelSentence({ ...running, method: 'venmo' })).toBe('The first day has started. If you cancel, nothing comes back.')
    expect(campSignupCancelSentence({ ...running, method: 'cash' })).toBe('The first day has started. If you cancel, you still owe $300, the full price.')
    expect(campSignupCancelSentence({ ...running, method: 'card', waitlist: true })).toBe('The first day has started. If you cancel, the late fee is $300, the full price.')
    expect(campSignupCancelSentence({ ...running, method: null, priceCents: 0 })).toBe('The first day has started. If you cancel, the late fee is the full price.')
  })

  it('counts from the very start, whatever the late fee before it was', () => {
    for (const lateRefundPct of [0, 50, 75, 100])
      expect(campSignupCancelSentence({ ...running, method: null, lateRefundPct, now: FIRST })).toBe('The first day has started. If you cancel, the late fee is $300, the full price.')
    expect(campSignupCancelSentence({ ...running, method: null, now: new Date(FIRST.getTime() - 1000) })).toContain('If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, the late fee is $150')
  })

  it('leaves a camp that is over as it was', () => {
    expect(campSignupCancelSentence({ ...running, underway: false, method: null })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that the late fee is $150, half the price.')
  })

  it('answers for each child by that child’s own first day', () => {
    const noah = { name: 'Noah Kim', priceCents: 15000, firstStart: FIRST }
    const leo = { name: 'Leo Kim', priceCents: 7500, firstStart: '2026-12-23T17:00:00.000Z' }
    const two = { ...running, priceCents: 22500, children: [leo, noah] }
    expect(campSignupCancelSentence({ ...two, method: null })).toBe([
      'Noah: the first day has started. If you cancel, the late fee is $150, the full price.',
      'Leo: free cancelling ended Wed, Dec 16 at 9 AM. If you cancel before Wed, Dec 23 at 9 AM, when the camp starts, the late fee is $37.50, half the price.',
    ].join('\n'))
    expect(campSignupCancelSentence({ ...two, method: 'venmo' })).toBe([
      'Noah: the first day has started. If you cancel, nothing comes back.',
      'Leo: free cancelling ended Wed, Dec 16 at 9 AM. If you cancel before Wed, Dec 23 at 9 AM, when Leo’s first day starts, Alex sends half the price back: $37.50. From then on, nothing comes back.',
    ].join('\n'))
    expect(campSignupCancelSentence({ ...two, method: 'cash' })).toContain('Noah: the first day has started. If you cancel, you still owe $150, the full price.')
    expect(campSignupCancelSentence({ ...two, method: 'card' })).toContain('Your card is charged now.\nNoah: the first day has started. If you cancel, nothing comes back.')
  })
})

describe('two children with their own first day', () => {
  const now = new Date('2026-12-10T09:00:00-08:00')
  const noah = { name: 'Noah Kim', priceCents: 7500, firstStart: '2026-12-21T17:00:00.000Z' }
  const leo = { name: 'Leo Kim', priceCents: 7500, firstStart: '2026-12-23T17:00:00.000Z' }
  const two = { ...base, now, priceCents: 15000, children: [leo, noah] }

  it('gives each child their own deadline and their own half', () => {
    expect(campSignupCancelSentence({ ...two, method: 'venmo' })).toBe([
      'Noah: free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $37.50. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.',
      'Leo: free to cancel until Wed, Dec 16 at 9 AM. After that, Alex sends half the price back: $37.50. From Wed, Dec 23 at 9 AM, when Leo’s first day starts, nothing comes back.',
    ].join('\n'))
    expect(campSignupCancelSentence({ ...two, method: 'card' })).toContain('Your card is charged now.\nNoah: free to cancel until Mon, Dec 14 at 9 AM.')
    expect(campSignupCancelSentence({ ...two, method: null })).toBe([
      'Noah: free to cancel until Mon, Dec 14 at 9 AM. After that the late fee is $37.50, half the price.',
      'Leo: free to cancel until Wed, Dec 16 at 9 AM. After that the late fee is $37.50, half the price.',
    ].join('\n'))
  })

  it('says for each child whether free cancelling is over', () => {
    const between = campSignupCancelSentence({ ...two, method: 'venmo', now: new Date('2026-12-15T09:00:00-08:00') })
    expect(between).toContain('Noah: free cancelling ended Mon, Dec 14 at 9 AM.')
    expect(between).toContain('Leo: free to cancel until Wed, Dec 16 at 9 AM.')
  })

  it('keeps one sentence with the sum when both start on the same day', () => {
    const same = { ...base, now, priceCents: 15000, children: [noah, { ...leo, firstStart: noah.firstStart }] }
    expect(campSignupCancelSentence({ ...same, method: 'venmo' })).toBe('Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $75. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.')
    expect(campSignupCancelSentence({ ...same, children: [noah], priceCents: 7500, method: 'venmo' })).toContain('half the price back: $37.50.')
  })
})
