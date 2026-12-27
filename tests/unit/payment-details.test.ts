import { describe, expect, it } from 'vitest'
import { detailsCardFeeFromLabel, detailsDayLabel, detailsDaysText, detailsMethodLabel, detailsPayByText, ownDueText, severalDays } from '@/lib/payment-details'

describe('payment details rows (46)', () => {
  it('ranges days in a row and names days with a gap one by one', () => {
    const gap = [{ startsAt: new Date('2026-12-21T17:00:00.000Z') }, { startsAt: new Date('2026-12-23T17:00:00.000Z') }]
    expect(detailsDaysText(gap, 'America/Los_Angeles')).toBe('Dec 21 and Dec 23')
    expect(detailsDaysText(gap.slice(0, 1), 'America/Los_Angeles')).toBe('Mon, Dec 21')
    const two = [new Date('2026-12-12T17:00:00.000Z'), new Date('2026-12-13T17:00:00.000Z')].map((startsAt) => ({ startsAt }))
    expect(detailsDaysText(two, 'America/Los_Angeles')).toBe('Dec 12 and Dec 13')
    const row = [18, 19, 20, 21, 22].map((day) => ({ startsAt: new Date(`2027-01-${day}T17:00:00.000Z`) }))
    expect(detailsDaysText(row, 'America/Los_Angeles')).toBe('Jan 18–22')
    const mixed = [new Date('2027-01-18T17:00:00.000Z'), new Date('2027-01-19T17:00:00.000Z'), new Date('2027-01-22T17:00:00.000Z')].map((startsAt) => ({ startsAt }))
    expect(detailsDaysText(mixed, 'America/Los_Angeles')).toBe('Jan 18, Jan 19 and Jan 22')
  })

  it('skips cancelled days', () => {
    const days = [
      { startsAt: new Date('2026-12-21T17:00:00.000Z'), status: 'scheduled' },
      { startsAt: new Date('2026-12-22T17:00:00.000Z'), status: 'cancelled' },
      { startsAt: new Date('2026-12-23T17:00:00.000Z'), status: 'scheduled' },
    ]
    expect(detailsDaysText(days, 'America/Los_Angeles')).toBe('Dec 21 and Dec 23')
  })

  it('names times when two sessions share a day', () => {
    const two = [{ startsAt: new Date('2026-12-23T17:00:00.000Z') }, { startsAt: new Date('2026-12-23T23:00:00.000Z') }]
    expect(detailsDaysText(two, 'America/Los_Angeles')).toBe('Wed, Dec 23 at 9 AM and 3 PM')
    const mixed = [{ startsAt: new Date('2026-12-20T17:00:00.000Z') }, ...two]
    expect(detailsDaysText(mixed, 'America/Los_Angeles')).toBe('Sun, Dec 20 and Wed, Dec 23 at 9 AM and 3 PM')
  })

  it('keeps one session per day as today', () => {
    const gap = [{ startsAt: new Date('2026-12-20T17:00:00.000Z') }, { startsAt: new Date('2026-12-23T17:00:00.000Z') }]
    expect(detailsDaysText(gap, 'America/Los_Angeles')).toBe('Dec 20 and Dec 23')
    const row = [28, 29, 30].map((day) => ({ startsAt: new Date(`2026-12-${day}T17:00:00.000Z`) }))
    expect(detailsDaysText(row, 'America/Los_Angeles')).toBe('Dec 28–30')
  })

  it('a cancelled twin adds no times', () => {
    const days = [
      { startsAt: new Date('2026-12-23T17:00:00.000Z'), status: 'scheduled' },
      { startsAt: new Date('2026-12-23T23:00:00.000Z'), status: 'cancelled' },
    ]
    expect(detailsDaysText(days, 'America/Los_Angeles')).toBe('Wed, Dec 23')
  })

  it('strips the Pay by prefix but keeps full sentences', () => {
    expect(detailsPayByText('Pay by Mon, Dec 14')).toBe('Mon, Dec 14')
    expect(detailsPayByText('Bring $45 cash on Sat, Jan 23')).toBe('Bring $45 cash on Sat, Jan 23')
    expect(detailsPayByText(null)).toBeNull()
  })
  it('asks for this row’s own cash when To do adds two children together', () => {
    const both = { dueText: 'Bring $70 cash to the lesson (Dec 3)', amountText: '$70', atCourt: true }
    expect(ownDueText(both, '$35')).toBe('Bring $35 cash to the lesson (Dec 3)')
    expect(ownDueText({ dueText: 'Pay by Mon, Dec 14', amountText: '$150', atCourt: false }, '$150')).toBe('Mon, Dec 14')
    expect(ownDueText(undefined, '$35')).toBeNull()
  })

  it('reads the card fee from the completed label', () => {
    expect(detailsCardFeeFromLabel('includes $11.51 card fee')).toBe('$11.51')
    expect(detailsCardFeeFromLabel('Paid by Zelle')).toBeNull()
  })

  it('names cash at court and missing methods', () => {
    expect(detailsMethodLabel('cash', false)).toBe('Cash at court')
    expect(detailsMethodLabel('venmo', false)).toBe('Venmo')
    expect(detailsMethodLabel(null, false)).toBe('Not selected')
    expect(detailsMethodLabel(null, true)).toBe('Not recorded')
  })

  it('names the day rows for tournaments and camps', () => {
    expect(detailsDayLabel('match', 1)).toBe('Tournament')
    expect(detailsDayLabel('match', 2)).toBe('Dates')
    expect(detailsDayLabel('camp', 1)).toBe('Camp day')
    expect(detailsDayLabel('camp', 3)).toBe('Camp days')
  })

  it.each([
    ['Dec 23', false], ['Sun, Dec 20', false], ['Sun, Dec 20 at 9 AM', false], ['Dec 20 at 9 AM and 1:30 PM', false], ['Jan 3, 2027', false],
    ['Dec 20 and Dec 23', true], ['Dec 20–23', true], ['Dec 31, 2026 – Jan 2, 2027', true], ['Dec 20, 23 and 26', true], ['Dec 20 at 9 AM and Dec 23', true],
  ])('%s names several days: %s', (text, several) => {
    expect(severalDays(text)).toBe(several)
  })
})
