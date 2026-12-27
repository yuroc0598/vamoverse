import { describe, expect, it } from 'vitest'
import { cancelQuestionDataOf, cancelQuestionModel, familyRefundLine, joinNames, type CancelQuestionData } from '@/lib/cancel-question'

function data(over: Partial<CancelQuestionData> = {}): CancelQuestionData {
  return {
    scope: 'session', title: 'Junior Development (10–14)', dayLabel: 'Tue, Dec 8', timeLabel: '4 PM',
    toldCount: 6, unit: 'family', names: [], waitlistCount: 0, inviteCloses: 0, inviteStays: false,
    cardCents: 14544, coachCents: 7000, families: [], empty: false, ...over,
  }
}

describe('cancel question (131, 284)', () => {
  it('titles a session and a day', () => {
    const one = cancelQuestionModel(data())
    expect(one.title).toBe('Cancel Junior Development (10–14) on Tue, Dec 8?')
    expect(one.what).toBe('Junior Development (10–14) at 4 PM.')
    expect(one.redLabel).toBe('Cancel Tue, Dec 8 session')
    expect(one.keepLabel).toBe('Keep session')
    expect(one.onlySession).toBe(true)
    const day = cancelQuestionModel(data({ scope: 'day', dayLabel: 'Sat, Dec 5', itemsText: 'Junior Match Play (10–14) at 9 AM and Saturday Match Play at 11 AM.' }))
    expect(day.title).toBe('Cancel everything you teach on Sat, Dec 5?')
    expect(day.what).toBe('Junior Match Play (10–14) at 9 AM and Saturday Match Play at 11 AM.')
    expect(day.redLabel).toBe('Cancel all events')
    expect(day.keepLabel).toBe('Keep events')
    expect(day.onlySession).toBe(false)
  })

  it('tells who is told, naming up to three', () => {
    expect(cancelQuestionModel(data()).told).toBe('6 families will be told.')
    expect(cancelQuestionModel(data({ toldCount: 7, unit: 'player' })).told).toBe('7 players will be told.')
    expect(cancelQuestionModel(data({ toldCount: 3, names: ['Ken', 'Nina', 'Jin'] })).told).toBe('3 families will be told: Ken, Nina and Jin.')
    expect(cancelQuestionModel(data({ toldCount: 1, unit: 'player', names: ['Maya'] })).told).toBe('1 player will be told: Maya.')
    expect(joinNames(['Ken', 'Nina'])).toBe('Ken and Nina')
  })

  it('adds waitlist, invite and reported lines', () => {
    expect(cancelQuestionModel(data({ waitlistCount: 2 })).extra).toEqual(['2 on the waitlist are told.'])
    expect(cancelQuestionModel(data({ inviteCloses: 1 })).extra).toEqual(['1 open invite closes.'])
    expect(cancelQuestionModel(data({ inviteCloses: 1, waitlistCount: 2 })).extra).toEqual(['1 open invite closes and 2 on the waitlist are told.'])
    expect(cancelQuestionModel(data({ inviteCloses: 2 })).extra).toEqual(['2 open invites close.'])
    expect(cancelQuestionModel(data({ inviteStays: true })).extra).toEqual(['The open invite stays, for the days that are left.'])
    expect(cancelQuestionModel(data({ reportedLine: 'Dave reported a payment. See the list.' })).extra).toEqual(['Dave reported a payment. See the list.'])
  })

  it('shows totals only past two, and names who sees the reason', () => {
    const many = cancelQuestionModel(data())
    expect(many.cardLine).toBe('$145.44 goes back to cards.')
    expect(many.coachLine).toBe('You send $70 back yourself.')
    expect(many.reasonSees).toBe('Everyone who is told sees this.')
    expect(many.familiesOpen).toBe(false)
    const one = cancelQuestionModel(data({ toldCount: 1, unit: 'player', names: ['Maya'] }))
    expect(one.cardLine).toBeNull()
    expect(one.coachLine).toBeNull()
    expect(one.reasonSees).toBe('Maya sees this.')
    expect(one.familiesOpen).toBe(true)
    const none = cancelQuestionModel(data({ cardCents: 0, coachCents: 0 }))
    expect(none.cardLine).toBeNull()
    expect(none.coachLine).toBeNull()
  })

  it('says nothing about money when no one is booked', () => {
    const model = cancelQuestionModel(data({ empty: true, toldCount: 0, families: [{ name: 'X', refunds: [{ kind: 'nothing' }] }] }))
    expect(model.told).toBe('No one is booked yet.')
    expect(model.cardLine).toBeNull()
    expect(model.coachLine).toBeNull()
    expect(model.families).toEqual([])
    expect(model.familiesOpen).toBe(false)
    expect(model.onlySession).toBe(false)
    expect(model.empty).toBe(true)
  })

  it('writes one line per way each family gets back', () => {
    expect(familyRefundLine({ kind: 'card', cents: 3636 })).toBe('$36.36 goes back to the card.')
    expect(familyRefundLine({ kind: 'direct', method: 'venmo', cents: 3500 })).toBe('I send $35 back by Venmo.')
    expect(familyRefundLine({ kind: 'direct', method: 'cash', cents: 3500 })).toBe('I send $35 back in cash.')
    expect(familyRefundLine({ kind: 'open', cents: 15000 })).toBe('$150 comes off the open bill.')
    expect(familyRefundLine({ kind: 'reported', text: 'Reported $300. See the list.' })).toBe('Reported $300. See the list.')
    expect(familyRefundLine({ kind: 'cardLater' })).toBe(`The card isn't charged.`)
    expect(familyRefundLine({ kind: 'prepaid', count: 1 })).toBe('1 prepaid lesson goes back.')
    expect(familyRefundLine({ kind: 'prepaid', count: 3 })).toBe('3 prepaid lessons go back.')
    expect(familyRefundLine({ kind: 'nothing' })).toBe(`Hadn't paid. Nothing goes back.`)
    const model = cancelQuestionModel(data({
      toldCount: 2, names: ['Dana'],
      families: [{ name: 'Dana · Ryan and Max', refunds: [{ kind: 'card', cents: 3636 }, { kind: 'nothing' }] }],
    }))
    expect(model.familiesTitle).toBe('What each family gets back')
    expect(model.families).toEqual([{ name: 'Dana · Ryan and Max', lines: ['$36.36 goes back to the card.', `Hadn't paid. Nothing goes back.`] }])
    expect(model.familiesOpen).toBe(true)
    expect(cancelQuestionModel(data({ unit: 'player' })).familiesTitle).toBe('What each player gets back')
  })
})

describe('cancelQuestionDataOf (base-6 preview)', () => {
  const previewOf = (over = {}) => ({
    cardCents: 9000, coachCents: 4000, empty: false, invitesClose: 1, invitesStay: 0,
    reasonNeeded: true, version: 'v1', waitlistCount: 2,
    told: { count: 3, names: ['Maya Chen', 'Dave Park', 'Noah Kim'], unit: 'family' },
    sessions: [{ id: 'ses_1', startsAt: new Date(), title: '3.5 Doubles Clinic' }],
    reportedPayments: [{ amountCents: 4000, name: 'Maya Chen' }],
    families: [
      { name: 'Maya Chen', lines: [{ amountCents: 9000, cardFeeCents: 0, lessons: null, method: null, priceCents: 9000, way: 'card' }] },
      { name: 'Dave Park', lines: [{ amountCents: 4000, cardFeeCents: null, lessons: null, method: 'venmo', priceCents: 4000, way: 'direct' }] },
      { name: 'Noah Kim', lines: [{ amountCents: 0, cardFeeCents: null, lessons: 2, method: null, priceCents: null, way: 'prepaid' }] },
    ],
    ...over,
  }) as never
  it('maps told, invites, sums and every refund way', () => {
    const data = cancelQuestionDataOf(previewOf(), { scope: 'session', title: '3.5 Doubles Clinic', dayLabel: 'Wed, Dec 9', timeLabel: '6–7:30 PM' })
    expect(data.toldCount).toBe(3)
    expect(data.unit).toBe('family')
    expect(data.inviteCloses).toBe(1)
    expect(data.inviteStays).toBe(false)
    expect(data.cardCents).toBe(9000)
    expect(data.coachCents).toBe(4000)
    expect(data.reportedLine).toBe('Maya Chen reported $40.')
    expect(data.families.map((f) => f.refunds)).toEqual([
      [{ kind: 'card', cents: 9000 }],
      [{ kind: 'direct', method: 'venmo', cents: 4000 }],
      [{ kind: 'prepaid', count: 2 }],
    ])
    const model = cancelQuestionModel(data)
    expect(model.families[1].lines).toEqual(['I send $40 back by Venmo.'])
  })
  it('passes empty and open invites through', () => {
    const data = cancelQuestionDataOf(previewOf({ empty: true, families: [], reportedPayments: [], invitesStay: 1, invitesClose: 0 }), { scope: 'day', title: '', dayLabel: 'Sat, Dec 5', itemsText: 'Two sessions.' })
    expect(data.empty).toBe(true)
    expect(data.inviteStays).toBe(true)
    expect(data.reportedLine).toBeNull()
    expect(cancelQuestionModel(data).told).toBe('No one is booked yet.')
  })
})
