import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

import { CancelMoneyView, cancelQuestionLabel } from '@/app/(public)/b/[id]/cancel-with-quote'
import type { CancelMoney } from '@/lib/moves-api'
import { afterCancelSentence, cancelledNotice } from '@/lib/move-format'

const TZ = 'America/Los_Angeles'
type Line = [way: string, method: string | null, priceCents: number]
const money = (over: Record<string, unknown>, lines: Line[]) => ({
  freeUntil: '2026-12-14T17:00:00.000Z', freeBecause: null, started: false, windowHours: 24, feePercent: 50, prepaidUsed: false, chargeAt: null, chargedCents: null,
  owedCents: 30000, paidCents: 0, reportedCents: null, lateFeeCents: 15000, cardFeeKeptCents: 0, remainingBillCents: null,
  receivedCents: 0, comesBackCents: 0, backByWay: lines.filter(([way]) => way !== 'nothing').map(([way, , cents]) => ({ way, cents })),
  back: { totalCents: lines.reduce((sum, line) => sum + line[2], 0), lines: lines.map(([way, method, priceCents]) => ({ way, method, priceCents, cardFeeCents: 0, lessons: 0 })) }, ...over,
}) as unknown as CancelMoney
const said = (value: CancelMoney, kind: string) => {
  const text = renderToStaticMarkup(createElement(CancelMoneyView, { money: value, coachFirst: 'Alex', timeZone: TZ, kind, hideRule: true })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return [text, cancelQuestionLabel(value, true, kind), cancelledNotice(value, 'Alex'), afterCancelSentence(value, 'Alex', kind, TZ)]
}

describe('both children leave late, and the money goes more than one way', () => {
  it('a camp bill with one child paid', () => {
    expect(said(money({ paidCents: 15000, receivedCents: 15000, comesBackCents: 7500, remainingBillCents: 7500 }, [['coach_sends', 'venmo', 7500], ['off_bill', null, 7500]]), 'camp')).toEqual([
      'Paid $150 Late fee $150 Alex sends back $75 Comes off your bill $75 Remaining camp bill $75 before card fee',
      'Cancel and get $75 back', 'Cancelled. You get $75 back. $75 is left to pay. Alex is told.',
      'Late fee $150. $75 is sent back by Venmo. $75 comes off your bill.'])
  })
  it('a camp bill with one child paid by card', () => {
    expect(said(money({ paidCents: 30000, receivedCents: 30479, comesBackCents: 15000, chargedCents: 30479, cardFeeKeptCents: 479 }, [['card', null, 7500], ['coach_sends', 'venmo', 7500]]), 'camp').slice(0, 3)).toEqual([
      'Paid $304.79 Late fee $150 Card fee $4.79 · not given back Back to your card $75 Alex sends back $75',
      'Cancel and get $150 back', 'Cancelled. You get $150 back. Alex is told.'])
  })
  it('a camp bill with one child reported', () => {
    expect(said(money({ reportedCents: 15000, remainingBillCents: 7500 }, [['if_arrived', 'venmo', 7500], ['off_bill', null, 7500]]), 'camp').slice(0, 3)).toEqual([
      'Reported by Venmo $150 · waiting for Alex Late fee $150 Alex sends back, if it arrived $75 Comes off your bill $75 Remaining camp bill $75 before card fee',
      'Cancel with a $150 late fee', 'Cancelled. $75 is left to pay. Alex is told.'])
  })
  it('a class never promises more than what comes back', () => {
    const lesson = { paidCents: 3000, chargedCents: 3000, owedCents: 6000, lateFeeCents: 3000 }
    expect(said(money({ ...lesson, receivedCents: 3000, comesBackCents: 1500 }, [['coach_sends', 'venmo', 1500], ['off_bill', 'venmo', 1500]]), 'group').slice(0, 2)).toEqual([
      'Paid $30 Late fee $30 Alex sends back $15 Comes off your bill $15', 'Cancel and get $15 back'])
    expect(said(money({ ...lesson, reportedCents: 3000 }, [['if_arrived', 'venmo', 1500], ['off_bill', 'venmo', 1500]]), 'group').slice(0, 2)).toEqual([
      'Reported by Venmo $30 · waiting for Alex Late fee $30 Alex sends back, if it arrived $15 Comes off your bill $15', 'Cancel with a $30 late fee'])
  })
  it('says half of the price for the whole sign-up, and half of the day for one day', () => {
    const value = money({ paidCents: 15000, receivedCents: 15000, comesBackCents: 7500, remainingBillCents: 7500 }, [['coach_sends', 'venmo', 7500], ['off_bill', null, 7500]])
    const rule = (whole: boolean) => renderToStaticMarkup(createElement(CancelMoneyView, { money: value, coachFirst: 'Alex', timeZone: TZ, kind: 'camp', whole }))
    expect(rule(true)).toContain('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of the price.')
    expect(rule(false)).toContain('Free cancelling ended Mon, Dec 14 at 9 AM. Alex keeps half of this day’s price.')
  })
  it('prints the server’s numbers and never adds up by itself', () => {
    const odd = said(money({ paidCents: 3000, receivedCents: 2999, comesBackCents: 1501, lateFeeCents: 3000 }, [['coach_sends', 'venmo', 1500], ['off_bill', 'venmo', 1500]]), 'group')
    expect(odd[0]).toContain('Paid $29.99')
    expect(odd[1]).toBe('Cancel and get $15.01 back')
  })
  it('one way stays as it was', () => {
    expect(said(money({ paidCents: 3000, chargedCents: 3000, lateFeeCents: 1500 }, [['coach_sends', 'venmo', 1500], ['nothing', null, 0]]), 'private')[1]).toBe('Cancel and get $15 back')
  })
})
