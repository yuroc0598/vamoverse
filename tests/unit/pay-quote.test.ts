import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { campKidSentence, campPayCancel, packSheetProps, packUseBy, payCancelSentence, payConfirmLabel, payWayLabel, payWayOptions, sentWaitingLine, venmoExplainer, zelleCopyLabel, zelleExplainer } from '@/lib/pay-quote'
import { businessNow } from '@/web/config'

const how = (overrides = {}) => ({
  method: 'venmo', amountCents: 6000, amountText: '60.00', note: '', payeeName: 'Alex Rivera',
  venmo: { handle: 'a', appUrl: '', webUrl: '', qr: null }, zelle: null, cash: false,
  sent: null, notReceivedAt: null, canMarkSent: true, sentLabel: 'I’ve sent it', payNow: true, ...overrides,
})

describe('pay sheet quote (46, 105)', () => {
  it('lists the bill’s way first with its amount, card with its fee', () => {
    const card = { amountCents: 6000, processingFeeCents: 211, totalCents: 6211 }
    const options = payWayOptions({ payByCard: card, how: how() as never })
    expect(options.map((o) => o.method)).toEqual(['venmo', 'card'])
    expect(options[0]).toEqual({ method: 'venmo', priceCents: 6000, feeCents: 0, totalCents: 6000 })
    expect(options[1]).toEqual({ method: 'card', priceCents: 6000, feeCents: 211, totalCents: 6211, cardSaved: null })
  })

  it('names the button by the way', () => {
    expect(payConfirmLabel('card', 6211)).toBe('Pay $62.11')
    expect(payConfirmLabel('venmo', 6000)).toBe('I’ve sent it')
    expect(payConfirmLabel('cash', 6000)).toBe('Pay at the court')
  })

  it('tells each way what to do and confirms a report', () => {
    expect(venmoExplainer({ amountText: '$60', coachFirst: 'Alex' })).toBe(
      'Opens Venmo with $60 to Alex filled in. Come back and tap I’ve sent it.',
    )
    expect(zelleExplainer({ amountText: '$60', contact: 'alex@riveratennis.com' })).toBe(
      'Send $60 by Zelle in your bank app to alex@riveratennis.com. Then tap I’ve sent it.',
    )
    expect(sentWaitingLine({ amountText: '$300', coachFirst: 'Alex' })).toBe('You paid $300 · waiting for Alex')
  })

  it('says what cancelling a lesson costs for each way', () => {
    const base = { rule: 'Free to cancel until Fri 11 AM.', coachFirst: 'Alex', priceCents: 6000, lateCents: 6000, backCents: 0, paidCents: 0, cardFeeCents: 211, feePercent: 100, campStartText: null }
    expect(payCancelSentence({ ...base, method: 'card' })).toBe(
      'Free to cancel until Fri 11 AM. Your card is charged now. If you cancel later, the late fee is $60, the full price. The $2.11 card fee isn’t given back.',
    )
    expect(payCancelSentence({ ...base, method: 'venmo' })).toBe(
      'Free to cancel until Fri 11 AM. Cancel by then and Alex pays you back. If you cancel later, the late fee is $60, the full price.',
    )
    expect(payCancelSentence({ ...base, method: 'cash' })).toBe(
      'Free to cancel until Fri 11 AM. If you cancel later, you still owe $60, the full price.',
    )
  })

  it('says what cancelling a camp costs with the camp tail', () => {
    const base = { rule: 'Free to cancel until Mon, Dec 14 at 9 AM.', coachFirst: 'Alex', priceCents: 30000, lateCents: 15000, backCents: 15000, paidCents: 30000, cardFeeCents: 927, feePercent: 50, campStartText: 'Mon, Dec 21 at 9 AM' }
    expect(payCancelSentence({ ...base, method: 'zelle' })).toBe(
      'Free to cancel until Mon, Dec 14 at 9 AM. After that, Alex sends half the price back: $150. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.',
    )
    expect(payCancelSentence({ ...base, method: 'card' })).toBe(
      'Your card is charged now. Free to cancel until Mon, Dec 14 at 9 AM. After that, half the price comes back: $150, without the card fee. From Mon, Dec 21 at 9 AM, when the camp starts, nothing comes back.',
    )
  })

  it('works out the hypothetical fee from the rule when the quote is still free', () => {
    expect(payCancelSentence({ rule: 'Free to cancel until Fri 11 AM.', coachFirst: 'Alex', method: 'venmo', priceCents: 9000, lateCents: 0, backCents: 0, paidCents: 0, cardFeeCents: 0, feePercent: 50, campStartText: null })).toBe(
      'Free to cancel until Fri 11 AM. Cancel by then and Alex pays you back. If you cancel later, the late fee is $45, half the price.',
    )
  })

  it('falls back to the rule when amounts are missing', () => {
    expect(payCancelSentence({ rule: 'Free to cancel until Fri 11 AM.', coachFirst: 'Alex', method: 'card', priceCents: 6000, lateCents: 0, backCents: 0, paidCents: 0, cardFeeCents: 211, feePercent: null, campStartText: null })).toBe(
      'Free to cancel until Fri 11 AM.',
    )
    expect(payCancelSentence({ rule: null, coachFirst: 'Alex', method: 'card', priceCents: 6000, lateCents: 6000, backCents: 0, paidCents: 0, cardFeeCents: 211, feePercent: 100, campStartText: null })).toBeNull()
  })

  it('says what a late bill costs without a free window', () => {
    const late = { rule: 'It’s less than 24 hours away, so it can’t be cancelled for free.', coachFirst: 'Alex', method: 'venmo', priceCents: 4000, lateCents: 2000, backCents: 4000, paidCents: 0, cardFeeCents: 151, feePercent: 50, campStartText: null } as const
    expect(payCancelSentence({ ...late })).toBe(
      'It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $20 late fee, Alex sends $20 back.',
    )
    expect(payCancelSentence({ ...late, method: 'cash' })).toBe(
      'It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel, you still owe $20.',
    )
    expect(payCancelSentence({ ...late, method: 'card' })).toBe(
      'It’s less than 24 hours away, so it can’t be cancelled for free. Your card is charged now. If you cancel: $20 late fee, $20 back. The $1.51 card fee isn’t given back.',
    )
    expect(payCancelSentence({ ...late, priceCents: 4000, lateCents: 4000, backCents: 4000, paidCents: 0 })).toBe(
      'It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $40 late fee, nothing back.',
    )
    expect(payCancelSentence({ ...late, paidCents: 4000, backCents: 2000 })).toBe(
      'It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $20 late fee, Alex sends $20 back.',
    )
    expect(payCancelSentence({ ...late, paidCents: 3000, backCents: 1000 })).toBe(
      'It’s less than 24 hours away, so it can’t be cancelled for free. If you cancel: $20 late fee, Alex sends $10 back.',
    )
  })

  it('names no late fee when there is none', () => {
    const free = { rule: 'Free to cancel until it starts.', coachFirst: 'Alex', method: 'venmo', priceCents: 4000, lateCents: 0, backCents: 0, paidCents: 0, cardFeeCents: 151, feePercent: 0, campStartText: null } as const
    expect(payCancelSentence({ ...free })).toBe(
      'Free to cancel until it starts. Cancel by then and Alex pays you back.',
    )
    expect(payCancelSentence({ ...free, method: 'card' })).toBe(
      'Free to cancel until it starts. Your card is charged now.',
    )
    expect(payCancelSentence({ ...free, method: 'cash' })).toBe('Free to cancel until it starts.')
  })

  it('names cash at court in the ways to pay', () => {
    expect(payWayLabel('cash')).toBe('Cash at court')
    expect(payWayLabel('venmo')).toBe('Venmo')
    expect(payWayLabel('card')).toBe('Card')
    expect(zelleCopyLabel('alex@riveratennis.com')).toBe('Copy email')
    expect(zelleCopyLabel('(415) 555-0142')).toBe('Copy phone')
  })

  it('adapts a pack quote to the pay sheet (13, 103)', () => {
    const quote = {
      package: { id: 'pkg1', name: '10 private lessons', credits: 10, durationMinutes: 60, kinds: ['private'], priceCents: 80000, validDays: 150 },
      payHow: { methodChoices: [], takesCash: false, venmoHandle: 'alex-rivera-tennis', venmoQr: null, zelleContact: 'alex@riveratennis.com', zelleQr: null },
      payOptions: [
        { method: 'card', priceCents: 80000, processingFeeCents: 2421, totalCents: 82421, cardTiming: 'at_booking' },
        { method: 'venmo', priceCents: 80000, processingFeeCents: 0, totalCents: 80000, cardTiming: null },
        { method: 'zelle', priceCents: 80000, processingFeeCents: 0, totalCents: 80000, cardTiming: null },
      ],
      suggestedMethod: 'card',
    } as never
    const now = businessNow()
    const props = packSheetProps(quote, { coachFirst: 'Alex', now })
    expect(props.bill).toEqual({ title: '10 private lessons with Alex', subtitle: '10 lessons · Private', amountText: '$800', playersText: 'Me' })
    expect(props.payByCard).toEqual({ amountCents: 80000, processingFeeCents: 2421, totalCents: 82421 })
    expect(props.how.venmo?.appUrl).toContain('recipients=alex-rivera-tennis&amount=800.00&note=10%20private%20lessons')
    expect(props.how.zelle?.contact).toBe('alex@riveratennis.com')
    expect(props.how.cash).toBe(false)
    expect(props.target).toEqual({ packageId: 'pkg1' })
    expect(props.payRequest).toEqual({ method: 'POST', path: '/v1/packages/pkg1/purchases', body: { method: 'card', seenCents: 80000 } })
    expect(props.cancel.rule).toBeNull()
    expect(props.extraLines[0]).toBe(`Private · 60 min each · Use by ${packUseBy(150, now, 'UTC')}.`)
    expect(props.reportLines).toEqual(['Available after Alex confirms payment.'])
  })

  it('sends back the version of the pack it shows, by card and outside', async () => {
    const quote = {
      package: { id: 'pkg1', name: '10 private lessons', credits: 10, durationMinutes: 60, kinds: ['private'], priceCents: 80000, validDays: 150 },
      version: '8f14e45fceea167a',
      payHow: { methodChoices: [], takesCash: true, venmoHandle: null, venmoQr: null, zelleContact: null, zelleQr: null },
      payOptions: [{ method: 'card', priceCents: 80000, processingFeeCents: 2421, totalCents: 82421, cardTiming: 'at_booking' }],
      suggestedMethod: 'card',
    } as never
    const props = packSheetProps(quote, { coachFirst: 'Alex' })
    expect(props.target).toEqual({ packageId: 'pkg1', packVersion: '8f14e45fceea167a' })
    expect((props.payRequest as { body: object }).body).toEqual({ method: 'card', seenCents: 80000, version: '8f14e45fceea167a' })
    const { readFileSync } = await import('node:fs')
    const sheet = readFileSync('src/components/pay-sheet.tsx', 'utf8')
    expect(sheet.split('seenCents: how.amountCents, version: target.packVersion').length - 1).toBe(2)
    expect(sheet.split('seenCents:').length - 1).toBe(2)
  })

  it('puts Card first and picked on a pack sheet even when the server suggests Venmo', () => {
    const quote = {
      package: { id: 'pkg1', name: '10 private lessons', credits: 10, durationMinutes: 60, kinds: ['private'], priceCents: 80000, validDays: 150 },
      payHow: { methodChoices: [], takesCash: false, venmoHandle: 'alex-rivera-tennis', venmoQr: null, zelleContact: null, zelleQr: null },
      payOptions: [
        { method: 'card', priceCents: 80000, processingFeeCents: 2421, totalCents: 82421, cardTiming: 'at_booking' },
        { method: 'venmo', priceCents: 80000, processingFeeCents: 0, totalCents: 80000, cardTiming: null },
      ],
      suggestedMethod: 'venmo',
    } as never
    const props = packSheetProps(quote, { coachFirst: 'Alex' })
    expect(props.how.method).toBeNull()
    expect(payWayOptions({ payByCard: props.payByCard, how: props.how })[0]?.method).toBe('card')
  })
})

describe('saved card flag (card ruling)', () => {
  it('carries cardSaved from the quote when the server sends it', () => {
    const card = { amountCents: 6000, processingFeeCents: 211, totalCents: 6211, cardSaved: true }
    const options = payWayOptions({ payByCard: card as never, how: how() as never })
    expect(options.find((o) => o.method === 'card')?.cardSaved).toBe(true)
  })
})

describe('camp bill cancel (shared with Money)', () => {
  const together = (over = {}) => ({
    back: { totalCents: 15000 }, cardFeeKeptCents: 0, chargeAt: null, feePercent: 50,
    freeBecause: 'rule', freeUntil: new Date('2026-12-14T17:00:00.000Z'), lateFeeCents: 0,
    paidCents: 0, prepaidUsed: false, remainingBillCents: null, ...over,
  })
  const input = (over = {}) => ({
    together: together(), timeZone: 'America/Los_Angeles', firstDayStartsAt: '2026-12-21T17:00:00.000Z',
    coachFirst: 'Alex', priceCents: 30000, cardFeeCents: 927, ...over,
  })
  it('reads the rule, fee and camp start from the together quote', () => {
    expect(campPayCancel(input() as never)).toEqual({
      rule: 'Free to cancel until Mon, Dec 14 at 9 AM.',
      coachFirst: 'Alex', priceCents: 30000, lateCents: 0, backCents: 15000, paidCents: 0,
      cardFeeCents: 927, feePercent: 50, campStartText: 'Mon, Dec 21 at 9 AM', prepaidUsed: false, freeEndedText: null,
    })
  })
  it('stays empty without a together quote', () => {
    expect(campPayCancel(input({ together: null }) as never)).toEqual({
      rule: null, coachFirst: 'Alex', priceCents: 30000, lateCents: 0, backCents: 0, paidCents: 0,
      cardFeeCents: 927, feePercent: null, campStartText: 'Mon, Dec 21 at 9 AM', prepaidUsed: false, freeEndedText: null,
    })
  })
})

describe('camp bill with different first days (281)', () => {
  const TZ = 'America/Los_Angeles'
  const NOW = new Date('2026-12-15T18:00:00.000Z')
  const players = [
    { name: 'Leo Kim', freeUntil: '2026-12-14T17:00:00.000Z', feePercent: 50 },
    { name: 'Noah Kim', freeUntil: '2026-12-16T17:00:00.000Z', feePercent: 50 },
  ]
  const parts = [
    { child: 'Leo Kim', day: 'Mon, Dec 21', dayId: 'd1', amountCents: 7500, lateFeeCents: 0 },
    { child: 'Leo Kim', day: 'Wed, Dec 23', dayId: 'd3', amountCents: 7500, lateFeeCents: 0 },
    { child: 'Noah Kim', day: 'Wed, Dec 23', dayId: 'd3', amountCents: 7500, lateFeeCents: 0 },
  ]
  const together = { freeUntil: '2026-12-14T17:00:00.000Z', feePercent: 50, paidCents: 0, back: { totalCents: 11250 } }
  const cancel = (firstDayStartsAt: string) => campPayCancel({
    together: together as never, timeZone: TZ, firstDayStartsAt, coachFirst: 'Alex',
    priceCents: 22500, cardFeeCents: 0,
    kids: { players, parts, refundFullDaysBefore: 7 }, now: NOW,
  })
  const leo = 'Leo: free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, half the price comes back: $75, without the card fee. From then on, nothing comes back.'
  const noah = 'Noah: free to cancel until Wed, Dec 16 at 9 AM. After that, half the price comes back: $37.50, without the card fee. From Wed, Dec 23 at 9 AM, when Noah’s first day starts, nothing comes back.'

  it('names each child’s own start from either row, earlier first', () => {
    for (const first of ['2026-12-23T17:00:00.000Z', '2026-12-21T17:00:00.000Z']) {
      const kids = cancel(first).kidCancels!
      expect(kids.map((k) => k.kid)).toEqual(['Leo', 'Noah'])
      expect(campKidSentence(kids, 'Alex', 'card')).toBe(`Your card is charged now.\n${leo}\n${noah}`)
    }
  })

  it('keeps one sentence when all children start together', () => {
    const same = campPayCancel({
      together: together as never, timeZone: TZ, firstDayStartsAt: '2026-12-21T17:00:00.000Z', coachFirst: 'Alex',
      priceCents: 22500, cardFeeCents: 0,
      kids: { players: players.map((p) => ({ ...p, freeUntil: '2026-12-14T17:00:00.000Z' })), parts, refundFullDaysBefore: 7 }, now: NOW,
    })
    expect(same.kidCancels).toBeUndefined()
  })

  it('starts a child after their cancelled first day', () => {
    const kids = campPayCancel({
      together: together as never, timeZone: TZ, firstDayStartsAt: '2026-12-21T17:00:00.000Z', coachFirst: 'Alex',
      priceCents: 22500, cardFeeCents: 0,
      kids: { players: [{ name: 'Noah Kim', freeUntil: '2026-12-14T17:00:00.000Z', feePercent: 50 }, { name: 'Leo Kim', freeUntil: '2026-12-16T17:00:00.000Z', feePercent: 50 }], parts, refundFullDaysBefore: 7 }, now: NOW,
    }).kidCancels!
    expect(kids.map((k) => k.kid)).toEqual(['Noah', 'Leo'])
    expect(campKidSentence(kids, 'Alex', 'card')).toContain('From Wed, Dec 23 at 9 AM, when Leo’s first day starts, nothing comes back.')
  })

  it('leaves out a child whose days are only late fees', () => {
    const kids = campPayCancel({
      together: together as never, timeZone: TZ, firstDayStartsAt: '2026-12-21T17:00:00.000Z', coachFirst: 'Alex',
      priceCents: 22500, cardFeeCents: 0,
      kids: {
        players: [...players, { name: 'Max Kim', freeUntil: '2026-12-14T17:00:00.000Z', feePercent: 50 }],
        parts: [...parts, { child: 'Max Kim', day: 'Mon, Dec 21', dayId: 'd1', amountCents: 0, lateFeeCents: 3750 }],
        refundFullDaysBefore: 7,
      }, now: NOW,
    }).kidCancels!
    expect(kids.map((k) => k.kid)).toEqual(['Leo', 'Noah'])
  })

  it('says it in each way’s words, without the card lead', () => {
    const kids = cancel('2026-12-21T17:00:00.000Z').kidCancels!
    expect(campKidSentence(kids, 'Alex', 'venmo')).toBe(
      'Leo: free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, Alex sends half the price back: $75. From then on, nothing comes back.\n' +
      'Noah: free to cancel until Wed, Dec 16 at 9 AM. After that, Alex sends half the price back: $37.50. From Wed, Dec 23 at 9 AM, when Noah’s first day starts, nothing comes back.',
    )
    expect(campKidSentence(kids, 'Alex', 'cash')).toContain('Leo: free cancelling ended Mon, Dec 14 at 9 AM. If you cancel before Mon, Dec 21 at 9 AM, when the camp starts, you still owe $75. From then on, you owe all of it.')
    expect(campKidSentence(kids, 'Alex', 'cash')).toContain('Noah: free to cancel until Wed, Dec 16 at 9 AM. After that, you still owe $37.50. From Wed, Dec 23 at 9 AM, when Noah’s first day starts, you owe all of it.')
  })

  it('keeps one sentence without the zone data or on a paid bill', () => {
    const base = { together: together as never, timeZone: TZ, firstDayStartsAt: '2026-12-21T17:00:00.000Z', coachFirst: 'Alex', priceCents: 22500, cardFeeCents: 0, now: NOW }
    expect(campPayCancel({ ...base, kids: { players, parts, refundFullDaysBefore: null } }).kidCancels).toBeUndefined()
    expect(campPayCancel({ ...base, together: { ...together, paidCents: 22500 } as never, kids: { players, parts, refundFullDaysBefore: 7 } }).kidCancels).toBeUndefined()
    expect(campPayCancel(base).kidCancels).toBeUndefined()
  })

  it('breaks the sheet sentence into lines', () => {
    const picker = readFileSync('src/components/pay-ways-picker.tsx', 'utf8')
    expect(picker).toContain('whitespace-pre-line text-sm text-muted-foreground">{sentence}')
  })
})
