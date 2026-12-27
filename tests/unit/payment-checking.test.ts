import { describe, expect, it } from 'vitest'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PaymentChecking } from '@/components/payment-checking'

const render = (pending: boolean) => renderToStaticMarkup(React.createElement(PaymentChecking, { pending }))

describe('still checking (199)', () => {
  it('shows the checking title and sentence while the server has one in flight', () => {
    const markup = render(true)
    expect(markup).toContain('role="status"')
    expect(markup).toContain('Checking your payment')
    expect(markup).toContain('This can take a minute. Please don’t pay again. Your booking shows the result.')
  })

  it('renders nothing once nothing is in flight', () => {
    expect(render(false)).toBe('')
  })
})
