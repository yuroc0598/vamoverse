import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/' }))

import { HoldNotice } from '@/components/hold-notice'
import { RegistrationActions } from '@/app/(app)/r/[id]/registration-actions'

const hold = { text: 'Your spot is held.', payLabel: 'Pay', letGoLabel: 'Let go' }

describe('held pay stays live past an open payment page (230)', () => {
  it('hold pay button is enabled with an open checkout', () => {
    const markup = renderToStaticMarkup(React.createElement(HoldNotice, { hold, target: { registrationId: 'reg_1' }, token: null }))
    expect(markup).toContain('>Pay</button>')
    expect(markup).not.toContain('disabled=""')
  })

  it('pay to confirm is enabled while a payment is pending', () => {
    const markup = renderToStaticMarkup(React.createElement(RegistrationActions, {
      registrationId: 'reg_1', token: null, status: 'held', cancelSummary: null, canCancel: false, held: false, pendingPayment: true, payByCard: null,
    }))
    expect(markup).toContain('Pay to confirm')
    expect(markup).not.toContain('disabled=""')
  })

  it('checking notice shows only when no pay entry is shown', () => {
    const withEntry = renderToStaticMarkup(React.createElement(RegistrationActions, {
      registrationId: 'reg_1', token: null, status: 'held', cancelSummary: null, canCancel: false, held: false, pendingPayment: true, payByCard: null,
    }))
    expect(withEntry).not.toContain('role="status"')
    const bare = renderToStaticMarkup(React.createElement(RegistrationActions, {
      registrationId: 'reg_1', token: null, status: 'confirmed', cancelSummary: null, canCancel: false, held: false, pendingPayment: true, payByCard: null,
    }))
    expect(bare).toContain('role="status"')
  })
})
