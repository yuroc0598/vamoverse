import { describe, expect, it } from 'vitest'
import { campDayNumberOf, cancelQuestionDataOf, cancelQuestionModel, type CancelQuestionData } from '@/lib/cancel-question'
import type { CoachCancelPreview } from '@/api/types.gen'

function data(over: Partial<CancelQuestionData> = {}): CancelQuestionData {
  return {
    scope: 'camp', title: 'Winter Junior Camp', dayLabel: 'Mon, Dec 21',
    toldCount: 6, unit: 'family', names: [], waitlistCount: 0, inviteCloses: 0, inviteStays: false,
    cardCents: 23202, coachCents: 15000, families: [], empty: false, ...over,
  }
}

function preview(over: Partial<CoachCancelPreview> = {}): CoachCancelPreview {
  return {
    cardCents: 0, coachCents: 0, empty: false, families: [], invitesClose: 0, invitesStay: 0,
    reasonNeeded: true, reportedPayments: [], sessions: [], told: { count: 0, unit: 'family', names: [] },
    version: 'v1', waitlistCount: 0, ...over,
  }
}

describe('camp cancel question (121, 132)', () => {
  it('titles a camp day and the whole camp', () => {
    const day = cancelQuestionModel(data({ dayNumber: 1, timeLabel: '9 AM' }))
    expect(day.title).toBe('Cancel Winter Junior Camp on Mon, Dec 21?')
    expect(day.what).toBe('Winter Junior Camp day 1 at 9 AM.')
    expect(day.redLabel).toBe('Cancel Mon, Dec 21 session')
    expect(day.keepLabel).toBe('Keep session')
    expect(day.onlySession).toBe(true)
    const all = cancelQuestionModel(data({ dayLabel: '' }))
    expect(all.title).toBe('Cancel Winter Junior Camp?')
    expect(all.redLabel).toBe('Cancel Winter Junior Camp')
    expect(all.keepLabel).toBe('Keep events')
  })

  it('says what each family gets back, with totals past two', () => {
    const model = cancelQuestionModel(data())
    expect(model.familiesTitle).toBe('What each family gets back')
    expect(model.cardLine).toBe('$232.02 goes back to cards.')
    expect(model.coachLine).toBe('You send $150 back yourself.')
    expect(cancelQuestionModel(data({ unit: 'player' })).familiesTitle).toBe('What each player gets back')
  })

  it('renders reported money as goes-back-if-arrived', () => {
    const shaped = cancelQuestionDataOf(preview({ reportedPayments: [{ name: 'Dave', amountCents: 7500 }] }), { scope: 'camp', title: 'Winter Junior Camp', dayLabel: 'Mon, Dec 21' })
    expect(shaped.reportedLines).toEqual(['$75 goes back, if it arrived.'])
    const lesson = cancelQuestionDataOf(preview({ reportedPayments: [{ name: 'Dave', amountCents: 7500 }] }), { scope: 'session', title: 'Private lesson', dayLabel: 'Sat, Dec 5' })
    expect(lesson.reportedLine).toBe('Dave reported $75.')
  })

  it('groups reported money by family', () => {
    const one = cancelQuestionDataOf(preview({ reportedPayments: [{ name: 'Dave', amountCents: 7500 }, { name: 'Dave', amountCents: 7500 }] }), { scope: 'camp', title: 'Winter Junior Camp', dayLabel: 'Mon, Dec 21' })
    expect(one.reportedLines).toEqual(['$150 goes back, if it arrived.'])
    const three = cancelQuestionDataOf(preview({ reportedPayments: [{ name: 'Dave', amountCents: 7500 }, { name: 'Sarah', amountCents: 7500 }, { name: 'Mia', amountCents: 7500 }] }), { scope: 'camp', title: 'Winter Junior Camp', dayLabel: 'Mon, Dec 21' })
    expect(three.reportedLines).toEqual(['Dave reported a payment. See the list.', 'Mia reported a payment. See the list.', 'Sarah reported a payment. See the list.'])
    expect(cancelQuestionModel(data({ reportedLines: three.reportedLines })).extra).toEqual(three.reportedLines)
  })

  it('numbers camp days from the first day, keeps the title when the number is missing', () => {
    const days = [
      { id: 'd3', startsAt: new Date('2026-12-23T09:00:00Z') },
      { id: 'd1', startsAt: new Date('2026-12-21T09:00:00Z') },
      { id: 'd2', startsAt: new Date('2026-12-22T09:00:00Z') },
    ]
    expect(campDayNumberOf(days, 'd1', 'America/Los_Angeles')).toBe(1)
    expect(campDayNumberOf(days, 'd3', 'America/Los_Angeles')).toBe(3)
    expect(campDayNumberOf(days, 'dx', 'America/Los_Angeles')).toBe(null)
    expect(cancelQuestionModel(data({ timeLabel: '9 AM' })).what).toBe('Winter Junior Camp.')
  })

  it('marks direct refunds that only go back if they arrived', () => {
    const line = (method: string, ifArrived?: boolean) => ({ way: 'direct' as const, method, amountCents: 15000, cardFeeCents: null, lessons: null, priceCents: null, ...(ifArrived ? { ifArrived } : {}) })
    const shaped = cancelQuestionDataOf(preview({ families: [{ name: 'Dave', lines: [line('venmo', true), line('cash', true)] }] }), { scope: 'camp', title: 'Winter Junior Camp', dayLabel: 'Mon, Dec 21' })
    expect(cancelQuestionModel(shaped).families[0].lines).toEqual(['$150 goes back by Venmo, if it arrived.', '$150 goes back in cash, if it arrived.'])
    const plain = cancelQuestionDataOf(preview({ families: [{ name: 'Dave', lines: [line('venmo')] }] }), { scope: 'camp', title: 'Winter Junior Camp', dayLabel: 'Mon, Dec 21' })
    expect(cancelQuestionModel(plain).families[0].lines).toEqual(['I send $150 back by Venmo.'])
  })
  it('numbers two sessions on one day as one day', () => {
    const days = [
      { id: 'd1', startsAt: new Date('2026-12-22T17:00:00Z') },
      { id: 'd2', startsAt: new Date('2026-12-23T17:00:00Z') },
      { id: 'd3', startsAt: new Date('2026-12-23T23:00:00Z') },
    ]
    expect(campDayNumberOf(days, 'd1', 'America/Los_Angeles')).toBe(1)
    expect(campDayNumberOf(days, 'd2', 'America/Los_Angeles')).toBe(2)
    expect(campDayNumberOf(days, 'd3', 'America/Los_Angeles')).toBe(2)

  })
})
