import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { BookPanel } from '@/app/(public)/s/[id]/book-panel'
import { BookingPaymentChoices } from '@/app/(public)/b/[id]/booking-actions'
import type { PayOption } from '@/server/modules/payments/payhow'
import type { SessionWithOptions } from '@/api/types.gen'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/s/lesson',
  useSearchParams: () => new URLSearchParams(),
}))

const cash: PayOption = { method: 'cash', cardTiming: null, priceCents: 4000, totalCents: 4000, processingFeeCents: 0 }
const player = { id: 'ply_1', name: 'Leo', junior: true, needsRatingOrTier: false, needsApproval: false, blocked: null, note: null }
const prepaid = 'Use a prepaid lesson (2 left)'
const session = {
  id: 'ses_1', title: '3.5 Doubles Clinic', providerName: 'Alex Rivera', startsAt: new Date('2026-12-10T02:00:00Z'),
  endsAt: new Date('2026-12-10T03:30:00Z'), timezone: 'America/Los_Angeles', locationName: 'Rally Park',
  priceCents: 4000, cancelWindowHours: 24, lateCancelFeePct: 50, noShowFeePct: 100, methods: ['cash'],
} as unknown as SessionWithOptions

function checkout(overrides: Partial<Parameters<typeof BookPanel>[0]> = {}) {
  return renderToStaticMarkup(createElement(BookPanel, {
    session, signedIn: true, family: [player], picked: [player.id], credits: 2,
    full: false, payOptions: [cash], suggestedMethod: null, noun: 'lesson', perLesson: true, plan: null, defaultStep: 'pay', ...overrides,
  }))
}

it('shows prepaid before the sole normal method as one exclusive choice', () => {
  const html = checkout()
  expect(html.match(/name="pay-way"/g)).toHaveLength(2)
  expect(html.match(/checked=""/g)).toHaveLength(1)
  expect(html).toContain(prepaid)
  expect(html.indexOf(prepaid)).toBeLessThan(html.indexOf('checked=""'))
  expect(html.indexOf('checked=""')).toBeLessThan(html.indexOf('Cash'))
  expect(html.indexOf(prepaid)).toBeLessThan(html.indexOf('Cash'))
})

it('does not offer prepaid with no balance, no player, or a full slot', () => {
  const sibling = { ...player, id: 'ply_2', name: 'Noah' }
  expect(checkout({ credits: 0 })).not.toContain(prepaid)
  expect(checkout({ picked: [], family: [player, sibling] })).not.toContain(prepaid)
  expect(checkout({ full: true })).not.toContain(prepaid)
  expect(checkout({ family: [{ ...player, needsApproval: true }] })).not.toContain(prepaid)
})

it('places existing-booking redemption before normal payment only when the server offers it', () => {
  const render = (left: number) => renderToStaticMarkup(createElement(BookingPaymentChoices, {
    bookingId: 'bkg_1', token: null, prepaidLessonsLeft: left,
  }, createElement('button', null, 'Pay normally')))
  expect(render(2)).toContain(prepaid)
  expect(render(2).indexOf(prepaid)).toBeLessThan(render(2).indexOf('Pay normally'))
  expect(render(0)).toBe('<button>Pay normally</button>')
})

it('names the sum and the address only while no prepaid lesson is ticked', async () => {
  const venmo: PayOption = { method: 'venmo', cardTiming: null, priceCents: 4000, totalCents: 4000, processingFeeCents: 0 }
  const sessionHow = { amountText: '$40', venmo: { handle: 'alex-tennis', appUrl: 'venmo://paycharge', webUrl: 'https://venmo.com/alex-tennis' }, zelle: null } as never
  const shown = checkout({ payOptions: [venmo], suggestedMethod: 'venmo', sessionHow })
  expect(shown).toContain('leading-9">$40</p>')
  expect(shown).toContain('alex-tennis')
  const { readFileSync } = await import('node:fs')
  const panel = readFileSync('src/app/(public)/s/[id]/book-panel.tsx', 'utf8')
  expect(panel).toContain('{creditPays ? formatMoney(0) : payTotal ?? formatMoney(weekBase)}')
  expect(panel).toContain("{!creditPays && payHow && (method === 'venmo' || method === 'zelle') && (")
  const slot = readFileSync('src/components/slot-booking.tsx', 'utf8')
  expect(slot).toContain('formatMoney(creditPays ? 0 : totalCents)')
  expect(slot).toContain("{!creditPays && howToPay && (method === 'venmo' || method === 'zelle') && (")
})

it('shows the way to pay for a weekly invitation, also when there is a single way', async () => {
  const { BookingActions } = await import('@/app/(public)/b/[id]/booking-actions')
  const render = (payOptions: PayOption[], preferredMethod: 'cash' | null = null) => renderToStaticMarkup(createElement(BookingActions, {
    bookingId: 'bkg_1', token: null, status: 'invited', card: 'none', cancelSummary: null, canCancel: false, priceCents: 4000,
    confirmAll: { count: 4, allLabel: 'Accept all 4 lessons', oneLabel: 'Only Dec 10' },
    invite: { payOptions, preferredMethod, payTitle: 'How you’ll pay', seriesText: null, saveCard: null },
  } as unknown as Parameters<typeof BookingActions>[0]))
  const single = render([cash])
  expect(single).toContain('How you’ll pay')
  expect(single).toMatch(/type="radio"[^>]*checked=""/)
  expect(single.match(/<button[^>]*disabled=""[^>]*>(?:<[^>]+>)*Accept all 4 lessons/)).toBeNull()
  const venmo: PayOption = { ...cash, method: 'venmo' }
  const several = render([cash, venmo])
  expect(several).not.toMatch(/type="radio"[^>]*checked=""/)
  expect(several).toMatch(/<button[^>]*disabled=""/)
  const free = render([])
  expect(free).not.toContain('How you’ll pay')
  expect(free).toContain('Accept all 4 lessons')
})
