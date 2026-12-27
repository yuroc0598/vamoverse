import { describe, expect, it } from 'vitest'
import { campDaysPriced, campPriceText, campSameDateDays, campSharedDays, coachEventPriceText, defaultEventDayId, eventDayButtonLabel, eventSpotsText, eventWaitlistText, signupDot, tournamentPriceText } from '@/lib/event-page'

describe('coach event page (V1)', () => {
  it('labels day buttons with the weekday and the day', () => {
    expect(eventDayButtonLabel('2026-12-21T17:00:00.000Z', 'America/Los_Angeles')).toBe('Mon 21')
  })

  it('adds the time to day buttons only when two share the day', () => {
    expect(eventDayButtonLabel('2026-12-23T17:00:00.000Z', 'America/Los_Angeles', true)).toBe('Wed 23 · 9 AM')
    expect(eventDayButtonLabel('2026-12-23T23:00:00.000Z', 'America/Los_Angeles', true)).toBe('Wed 23 · 3 PM')
    expect(eventDayButtonLabel('2026-12-23T17:00:00.000Z', 'America/Los_Angeles')).toBe('Wed 23')
  })

  it('says where a moved day was, and cancelled instead when gone', () => {
    expect(eventDayButtonLabel('2026-12-20T17:00:00.000Z', 'America/Los_Angeles', false, '2026-12-21T17:00:00.000Z')).toBe('Sun 20 · was Mon 21')
    expect(eventDayButtonLabel('2026-12-23T23:00:00.000Z', 'America/Los_Angeles', true, '2026-12-21T17:00:00.000Z')).toBe('Wed 23 · was Mon 21 · 3 PM')
    expect(eventDayButtonLabel('2026-12-23T23:00:00.000Z', 'America/Los_Angeles', true, '2026-12-21T17:00:00.000Z', true)).toBe('Wed 23 · cancelled · 3 PM')
    expect(eventDayButtonLabel('2026-12-22T17:00:00.000Z', 'America/Los_Angeles', false, null, true)).toBe('Tue 22 · cancelled')
  })

  it('marks days that carry two scheduled sessions', () => {
    const days = [
      { startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-23T23:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-20T17:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-24T17:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-24T23:00:00.000Z', status: 'cancelled' },
    ]
    expect(campSharedDays(days, 'America/Los_Angeles')).toEqual(new Set(['2026-12-23']))
  })

  it('counts a cancelled twin for the day buttons', () => {
    const days = [
      { startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' },
      { startsAt: '2026-12-23T23:00:00.000Z', status: 'cancelled' },
      { startsAt: '2026-12-20T17:00:00.000Z', status: 'scheduled' },
    ]
    expect(campSameDateDays(days, 'America/Los_Angeles')).toEqual(new Set(['2026-12-23']))
  })

  it('picks the first coming day, then the first scheduled day', () => {
    const days = [
      { id: 'a', startsAt: '2026-12-21T17:00:00.000Z', status: 'cancelled' },
      { id: 'b', startsAt: '2026-12-23T17:00:00.000Z', status: 'scheduled' },
      { id: 'c', startsAt: '2026-12-25T17:00:00.000Z', status: 'scheduled' },
    ]
    expect(defaultEventDayId(days, new Date('2026-12-22T00:00:00.000Z'))).toBe('b')
    expect(defaultEventDayId(days, new Date('2026-12-30T00:00:00.000Z'))).toBe('b')
    expect(defaultEventDayId([], new Date())).toBeNull()
  })

  it('prices the days that are left', () => {
    expect(campPriceText(8500, 2, 3)).toBe('$170 for the 2 days left')
    expect(campPriceText(8500, 3, 3)).toBe('$255 for all 3 days')
    expect(campPriceText(8500, 2, 2, true)).toBe('$170 for the 2 sessions')
    expect(campPriceText(7500, 1, 1)).toBe('$75 for the day')
    expect(campPriceText(7500, 1, 3)).toBe('$75 for the day left')
  })

  it('prices a tournament exactly, or from the lowest price', () => {
    expect(tournamentPriceText(1, 3000, 3000)).toBe('$30')
    expect(tournamentPriceText(3, 3000, 2500)).toBe('from $25')
    expect(tournamentPriceText(3, 0, 0)).toBeNull()
    expect(tournamentPriceText(1, 0, 0)).toBeNull()
  })

  it('hides the price when there is nothing to buy', () => {
    const methods = ['card']
    const one = [{ dayIds: [], perDayCents: 0, currentPriceCents: 3000 }]
    const none: { status: string }[] = []
    expect(coachEventPriceText({ status: 'cancelled', methods }, { days: none, options: one, priceFromCents: 0 }, false, 0)).toBeNull()
    expect(coachEventPriceText({ status: 'open', methods }, { days: none, options: [], priceFromCents: 0 }, false, 0)).toBeNull()
    expect(coachEventPriceText({ status: 'open', methods: [] }, { days: none, options: [], priceFromCents: 0 }, false, 0)).toBe('Free')
    expect(coachEventPriceText({ status: 'open', methods }, { days: none, options: [{ dayIds: [], perDayCents: 0, currentPriceCents: 3000 }], priceFromCents: 3000 }, false, 0)).toBe('$30')
  })

  it('hides the camp price when every day is cancelled', () => {
    const methods = ['card']
    const allGone = [{ status: 'cancelled' }, { status: 'cancelled' }]
    const detail = { days: allGone, options: [], priceFromCents: 8500 }
    expect(coachEventPriceText({ status: 'open', methods }, detail, true, 0)).toBeNull()
    const oneLeft = [{ status: 'cancelled' }, { status: 'scheduled' }]
    expect(coachEventPriceText({ status: 'open', methods }, { days: oneLeft, options: [], priceFromCents: 8500 }, true, 1)).toBe('$85 for the day left')
    const twice = [{ status: 'scheduled' }, { status: 'scheduled' }]
    expect(coachEventPriceText({ status: 'open', methods }, { days: twice, options: [{ dayIds: ['a', 'b'], perDayCents: 7500, currentPriceCents: 15000, dayCount: 2 }], priceFromCents: 15000 }, true, 2, true)).toBe('$150 for the 2 sessions')
  })

  it('counts cancelled days in the camp total', () => {
    const methods = ['card']
    const opt = (dayCount: number) => [{ dayIds: ['a', 'b', 'c'], perDayCents: 8500, currentPriceCents: 0, dayCount }]
    const three = [{ status: 'scheduled' }, { status: 'scheduled' }, { status: 'scheduled' }]
    expect(coachEventPriceText({ status: 'open', methods }, { days: three, options: opt(3), priceFromCents: 0 }, true, 3)).toBe('$255 for all 3 days')
    const twoLeft = [{ status: 'scheduled' }, { status: 'scheduled' }, { status: 'cancelled' }]
    expect(coachEventPriceText({ status: 'open', methods }, { days: twoLeft, options: opt(2), priceFromCents: 0 }, true, 2)).toBe('$170 for the 2 days left')
    const oneLeft = [{ status: 'scheduled' }, { status: 'cancelled' }, { status: 'cancelled' }]
    expect(coachEventPriceText({ status: 'open', methods }, { days: oneLeft, options: opt(1), priceFromCents: 0 }, true, 1)).toBe('$85 for the day left')
  })

  it('prices a running camp by every day that isn’t cancelled, like the server does', () => {
    const day = (date: number, status = 'scheduled') => ({ status, startsAt: `2026-12-${date}T17:00:00.000Z`, endsAt: `2026-12-${date}T20:00:00.000Z` })
    const three = [day(28), day(29), day(30)]
    const off = [day(28), day(29, 'cancelled'), day(30)]
    const priced = (days: typeof three, now: string) => {
      const count = campDaysPriced(days, new Date(now))
      const options = [{ dayIds: ['a', 'b', 'c'], perDayCents: 8500, currentPriceCents: 25500, dayCount: 3 }]
      return [count, coachEventPriceText({ status: 'published', methods: ['cash'] }, { days, options, priceFromCents: 25500 }, true, count)]
    }
    for (const now of ['2026-12-20T17:00:00Z', '2026-12-28T17:00:00Z', '2026-12-28T21:00:00Z', '2026-12-30T19:59:59Z']) {
      expect(priced(three, now)).toEqual([3, '$255 for all 3 days'])
      expect(priced(off, now)).toEqual([2, '$170 for the 2 days left'])
    }
    expect(campDaysPriced(three, new Date('2026-12-30T20:00:00Z'))).toBe(0)
  })

  it('counts the waitlist like the mock', () => {
    expect(eventWaitlistText(0)).toBe('0 waitlist')
  })

  it('keeps a held or offered place out of the free ones', () => {
    expect(eventSpotsText(6, 5, 0)).toBe('1 spot left')
    expect(eventSpotsText(6, 5, 1)).toBe('0 spots left · 1 held')
    expect(eventSpotsText(6, 2, 1)).toBe('3 spots left · 1 held')
    expect(eventSpotsText(6, 6, 1)).toBe('0 spots left · 1 held')
    expect(eventSpotsText(6, 4, 0)).toBe('2 spots left')
  })

  it('calls only somebody who is signed up paid or owing', () => {
    expect(signupDot({ status: 'confirmed', statusLabel: 'Signed up', owedCents: 0 })).toEqual({ label: 'Paid', tone: 'paid' })
    expect(signupDot({ status: 'confirmed', statusLabel: 'Signed up', owedCents: 25500 })).toEqual({ label: 'Owes', tone: 'owes' })
    for (const [status, statusLabel] of [['invited', 'Spot offered until Tue, Dec 1, 4:26 AM'], ['offered', 'Spot offered until Tue, Dec 1, 4:26 AM'], ['invited', 'Invited'], ['held', 'Held until 4:26 AM'], ['waitlisted', 'Waitlist']])
      expect(signupDot({ status, statusLabel, owedCents: 0 })).toEqual({ label: statusLabel, tone: 'open' })
  })
})
