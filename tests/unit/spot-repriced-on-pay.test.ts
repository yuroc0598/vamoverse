import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ answer: undefined as unknown, buttons: [] as { children: ReactNode; onClick: () => Promise<void> }[], refresh: vi.fn(), warning: vi.fn(), assign: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: seen.refresh, push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }))
vi.mock('sonner', () => ({ toast: { warning: seen.warning, success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/client/actions', () => ({ useAction: () => ({ run: async () => seen.answer, pending: false }) }))
vi.mock('@/components/ui/button', () => ({ Button: (props: (typeof seen.buttons)[number]) => { seen.buttons.push(props); return createElement('button', null, props.children) } }))

const { HoldNotice } = await import('@/components/hold-notice')
const { RegistrationActions } = await import('@/app/(app)/r/[id]/registration-actions')
vi.stubGlobal('window', { location: { assign: seen.assign } })

const line = 'It now costs $320, not $300. Nothing was booked or charged.'
const pages = {
  'the held spot': ['Pay', () => createElement(HoldNotice, { hold: { text: 'Your spot is held.', payLabel: 'Pay', letGoLabel: 'Let go' }, target: { registrationId: 'reg_1' }, token: null })],
  'the sign-up page': ['Pay to confirm', () => createElement(RegistrationActions, { registrationId: 'reg_1', token: null, status: 'held', cancelSummary: null, canCancel: false, held: false, pendingPayment: false, payByCard: null })],
} as const

async function pay(page: keyof typeof pages, answer: unknown) {
  const [label, make] = pages[page]
  seen.answer = answer
  renderToStaticMarkup(make())
  await seen.buttons.find((b) => b.children === label)!.onClick()
}

describe.each(Object.keys(pages) as (keyof typeof pages)[])('paying from %s', (page) => {
  beforeEach(() => { seen.buttons.length = 0; vi.clearAllMocks() })

  it('says the new price and stays, when the price has changed', async () => {
    await pay(page, { checkoutUrl: null, repriced: { wasCents: 30000, nowCents: 32000, line } })
    expect(seen.warning.mock.calls.map(([text]) => text)).toEqual([line])
    expect(seen.refresh).toHaveBeenCalledOnce()
    expect(seen.assign).not.toHaveBeenCalled()
  })

  it('goes to the card page, when there is a link', async () => {
    await pay(page, { checkoutUrl: 'https://pay.example/1', repriced: null })
    expect(seen.assign).toHaveBeenCalledExactlyOnceWith('https://pay.example/1')
    expect(seen.warning).not.toHaveBeenCalled()
    expect(seen.refresh).not.toHaveBeenCalled()
  })

  it('reads the page again after a refusal', async () => {
    await pay(page, undefined)
    expect(seen.refresh).toHaveBeenCalledOnce()
    expect(seen.warning).not.toHaveBeenCalled()
  })
})
