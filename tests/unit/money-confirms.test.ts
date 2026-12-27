import { describe, expect, it } from 'vitest'
import { recordRefundBody, recordRefundTitle, REFUND_COPY } from '@/lib/refund-confirm'
import { GOT_IT_COPY, gotItFallbackTitle } from '@/lib/got-it-confirm'
import { SENT_NOTHING_OWED, SENT_REPORT_COPY, sentAmountChangedText, sentReportTitle, unsignedAmount } from '@/lib/sent-confirm'

describe('record refund asks first (107)', () => {
  it('names the amount and the recipient, and the lesson payment it was for', () => {
    expect(recordRefundTitle({ amountText: '−$35', firstName: 'Dave' })).toBe('Record $35 refund to Dave?')
    expect(recordRefundBody({ whenText: 'Thu, Dec 3', kind: 'booking', methodLabel: 'Venmo' })).toBe(
      'For the Dec 3 lesson payment, by Venmo. Only record money you already sent.')
    expect(REFUND_COPY.record).toBe('Record sent')
    expect(REFUND_COPY.back).toBe('Back')
  })

  it('says session payment when the bill is not a lesson', () => {
    expect(recordRefundBody({ whenText: 'Sat, Dec 5', kind: 'booking', methodLabel: 'Venmo', name: 'Cardio Tennis Cardio Tennis · Sam' })).toBe(
      'For the Dec 5 session payment, by Venmo. Only record money you already sent.')
    expect(recordRefundBody({ whenText: 'Thu, Dec 3', kind: 'booking', methodLabel: 'Venmo', name: 'Private lesson Leo’s private lesson · Leo' })).toBe(
      'For the Dec 3 lesson payment, by Venmo. Only record money you already sent.')
  })

  it('takes the noun from the server kind when it is there', () => {
    expect(recordRefundBody({ whenText: 'Sat, Dec 5', kind: 'booking', methodLabel: 'Venmo', name: 'Cardio Tennis Cardio Tennis · Sam', sessionKind: 'lesson' })).toBe(
      'For the Dec 5 lesson payment, by Venmo. Only record money you already sent.')
    expect(recordRefundBody({ whenText: 'Mon, Dec 21', kind: 'registration', methodLabel: 'Venmo', sessionKind: 'camp' })).toBe(
      'For the Dec 21 camp payment, by Venmo. Only record money you already sent.')
  })
})

describe('got it asks first (106)', () => {
  it('confirms a reported payment with the received sentence', () => {
    expect(gotItFallbackTitle({ amountText: '$300', person: 'Dave', methodLabel: 'Venmo', title: 'Winter Junior Camp · Noah and Leo' })).toBe(
      'Received $300 from Dave by Venmo for Winter Junior Camp · Noah and Leo?')
    expect(GOT_IT_COPY.markReceived).toBe('Mark received')
  })
})

describe('payment-sent confirmation (157)', () => {
  it('names the amount, the coach and the camp, and says no money moves here', () => {
    expect(sentReportTitle({ amountText: '$300', coachName: 'Alex', itemTitle: 'Winter Junior Camp', playersText: 'Noah and Leo' })).toBe(
      'Report $300 sent to Alex for Winter Junior Camp · Noah and Leo?')
    expect(SENT_REPORT_COPY.body).toBe('No money moves here. Only report what you already sent.')
    expect(SENT_REPORT_COPY.report).toBe('Report payment sent')
    expect(SENT_REPORT_COPY.back).toBe('Back')
  })

  it('names the way to pay when the bill already has one', () => {
    expect(sentReportTitle({ amountText: '$60', coachName: 'Alex', itemTitle: 'Leo’s lesson', methodLabel: 'Venmo' })).toBe(
      'Report $60 sent by Venmo to Alex for Leo’s lesson?')
    expect(sentReportTitle({ amountText: '$60', coachName: 'Alex', itemTitle: 'Leo’s lesson', methodLabel: 'Cash at court', method: 'cash' })).toBe(
      'Report $60 paid in cash to Alex for Leo’s lesson?')
  })

  it('reports a changed bill and an empty one without reporting anything', () => {
    expect(sentAmountChangedText('$250')).toBe('The amount changed to $250. Nothing was reported. Review it again.')
    expect(SENT_NOTHING_OWED).toBe('Nothing is owed any more. Nothing was reported.')
    expect(unsignedAmount('−$300')).toBe('$300')
  })
})
