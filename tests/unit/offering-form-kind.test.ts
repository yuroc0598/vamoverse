import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { OfferingForm } from '@/components/offering-form'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/offerings/new', useSearchParams: () => new URLSearchParams() }))

const settings = {
  offersHitting: true, offersCoaching: true, timezone: 'America/Los_Angeles', safetyStatus: 'verified',
  ratePrivateCents: 9000, rateSemiPrivateCents: 5000, rateGroupCents: 3500, rateHittingCents: 4000,
  payHow: { methodChoices: [] },
}

function render(props = {}) {
  return renderToStaticMarkup(createElement(OfferingForm, { settings: settings as never, courts: [], today: '2026-12-01', ...props }))
}

describe('offering form kind (96)', () => {
  it('asks what is offered without a menu kind', () => {
    expect(render()).toContain('What are you offering?')
  })
  it('hides the question when the + menu answered it', () => {
    for (const initialKind of ['private', 'group', 'hitting'] as const) {
      expect(render({ initialKind })).not.toContain('What are you offering?')
    }
  })
  it('keeps the menu-tapped kind when its switch is off', () => {
    const noHitting = { ...settings, offersHitting: false }
    expect(render({ settings: noHitting as never, initialKind: 'hitting' })).not.toContain('What are you offering?')
    const noCoaching = { ...settings, offersCoaching: false }
    for (const initialKind of ['private', 'group'] as const) {
      expect(render({ settings: noCoaching as never, initialKind })).not.toContain('What are you offering?')
    }
  })
  it('prefills paid hitting with 90 min, $60-or-own, the first court and the preview line', () => {
    const courts = [{ id: 'c1', name: 'Fremont Tennis Center' }]
    const html = render({ settings: { ...settings, offersHitting: false, rateHittingCents: null } as never, courts: courts as never, start: { date: '2026-12-03', time: '20:00' }, initialKind: 'hitting', initialDurationMinutes: 90, initialPriceCents: 6000 })
    expect(html).toContain('Players will see')
    expect(html).toContain('Fremont Tennis Center')
    expect(html).toContain('$60 for 90 min')
    expect(html).not.toContain('What are you offering?')
    const own = render({ courts: courts as never, start: { date: '2026-12-03', time: '20:00' }, initialKind: 'hitting', initialDurationMinutes: 90, initialPriceCents: 4000 })
    expect(own).toContain('$40 for 90 min')
  })
  it('survives an emptied date for every kind with no preview and a required date', () => {
    for (const initialKind of ['private', 'group', 'hitting'] as const) {
      const html = render({ initialKind, start: { date: '', time: '18:00' } })
      expect(html).not.toContain('Players will see')
      expect(html).toContain('type="date"')
      expect(html).toContain('required')
    }
  })
})
