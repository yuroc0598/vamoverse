import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

const { OfferingForm } = await import('@/components/offering-form')
const { EventForm } = await import('@/components/events/event-form')

const courts = [{ id: 'crt_1', name: 'Fremont Tennis Center', active: true }, { id: 'crt_2', name: 'South Courts', active: true }]
const typed = { courtId: null, locationName: 'Central Park' }
const saved = { courtId: 'crt_2', locationName: null }
const nowhere = { courtId: null, locationName: null }
const lesson = { id: 'off_1', kind: 'group', title: 'Clinic', audience: 'all', startDate: '2027-01-04', startTime: '18:00', durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: [2], repeatEveryWeeks: 1, endDate: null, capacity: 4, priceCents: 0, methods: [], visibility: 'public', locationNote: null }
const settings = { offersHitting: true, offersCoaching: true, timezone: 'America/Los_Angeles', payHow: { methodChoices: [] } }
const camp = { eventId: 'evt_1', timezone: 'America/Los_Angeles', kind: 'camp', title: 'Serve Camp', audience: 'adults', methods: [], capacity: 8, refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 }, listed: true, days: ['2027-01-18'], startTime: '09:00', endTime: '12:00', status: 'published', options: [] }
const defaults = { courts, defaultCourtId: 'crt_1', methodChoices: [], audiences: [{ value: 'adults', allowed: true }], timezone: 'America/Los_Angeles' }

function lessonPlace(place: object | null): string {
  const page = renderToStaticMarkup(createElement(OfferingForm, { settings, courts, today: '2027-01-01', ...(place && { offering: { ...lesson, ...place } }) } as never))
  return page.match(/aria-checked="true" data-court-chip="([^"]*)"/)?.[1] || (page.match(/value="(Central Park)"/)?.[1] ?? '')
}
function campPlace(place: object | null): string {
  const page = renderToStaticMarkup(createElement(EventForm, { defaults, today: '2027-01-01', ...(place && { initial: { ...camp, ...place } }) } as never))
  return page.match(/<option value="(crt_[^"]*)" selected=""/)?.[1] || (page.match(/value="(Central Park)"/)?.[1] ?? '')
}

describe('the place in the form', () => {
  it('stays what it was when a lesson or a camp is edited', () => {
    expect([lessonPlace(typed), lessonPlace(saved), lessonPlace(nowhere)]).toEqual(['Central Park', 'crt_2', ''])
    expect([campPlace(typed), campPlace(saved), campPlace(nowhere)]).toEqual(['Central Park', 'crt_2', ''])
  })

  it('starts at the coach’s court for a new lesson or camp', () => {
    expect([lessonPlace(null), campPlace(null)]).toEqual(['crt_1', 'crt_1'])
  })
})
