import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { BookPanel } from '@/app/(public)/s/[id]/book-panel'
import { BookingPaymentChoices } from '@/app/(public)/b/[id]/booking-actions'
import type { PayOption } from '@/server/modules/payments/payhow'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/s/lesson',
  useSearchParams: () => new URLSearchParams(),
}))

const cash: PayOption = { method: 'cash', cardTiming: null, priceCents: 4000, totalCents: 4000, processingFeeCents: 0 }
const player = { id: 'ply_1', name: 'Leo', junior: true, needsRatingOrTier: false, needsApproval: false, blocked: null, note: null }
const prepaid = 'Use a prepaid lesson (2 left)'

function checkout(overrides: Partial<Parameters<typeof BookPanel>[0]> = {}) {
  return renderToStaticMarkup(createElement(BookPanel, {
    sessionId: 'ses_1', signedIn: true, family: [player], picked: [player.id], credits: 2,
    full: false, payOptions: [cash], suggestedMethod: null, noun: 'lesson', perLesson: true, ...overrides,
  }))
}

it('shows prepaid before the sole normal method as one exclusive choice', () => {
  const html = checkout()
  expect(html.match(/name="pay-method"/g)).toHaveLength(2)
  expect(html.match(/checked=""/g)).toHaveLength(1)
  expect(html).toContain(prepaid)
  expect(html.indexOf('checked=""')).toBeLessThan(html.indexOf(prepaid))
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
