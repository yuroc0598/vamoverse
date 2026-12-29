import { describe, expect, it } from 'vitest'
import * as React from 'react'
import { readFileSync } from 'fs'
import { join } from 'path'
import { renderToStaticMarkup } from 'react-dom/server'
import { PayOptionPicker, feeText } from '@/components/pay-option-picker'
import { INVITE_COPY, PAY_METHOD_LABELS } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'

const option = (method: PayMethod, fee = 0) => ({ method, priceCents: 5000, processingFeeCents: fee, totalCents: 5000 + fee, cardTiming: null })
const render = (props: Partial<React.ComponentProps<typeof PayOptionPicker>> = {}) =>
  renderToStaticMarkup(React.createElement(PayOptionPicker, { options: [option('card', 175), option('venmo')], value: null, onChange: () => undefined, name: 'pay', ...props }))
const legend = (markup: string) => markup.match(/<legend[^>]*>([^<]*)<\/legend>/)?.[1]

describe('the booking payment picker default heading', () => {
  it('reads How you’ll pay, in first person, with the same typographic apostrophe the screen already used', () => {
    expect(legend(render())).toBe('How you’ll pay')
    expect(render()).not.toContain('How I’ll pay')
    expect(render()).not.toContain('How I&#x27;ll pay')
  })

  it('still lets a caller pass its own heading, so an override is shown exactly as given', () => {
    expect(legend(render({ title: 'How will you pay?' }))).toBe('How will you pay?')
    expect(legend(render({ title: 'Anything else' }))).toBe('Anything else')
  })

  it('leaves the payment behavior alone: nothing under two methods, the same method labels, fees, radios, ordering and checked state', () => {
    expect(render({ options: [option('card')] })).toBe('')
    expect(render({ options: [] })).toBe('')
    const markup = render({ value: 'venmo', first: 'venmo' })
    expect(markup.indexOf(PAY_METHOD_LABELS.venmo)).toBeLessThan(markup.indexOf(PAY_METHOD_LABELS.card))
    expect(markup.match(/type="radio"/g)).toHaveLength(2)
    expect(markup.match(/name="pay"/g)).toHaveLength(2)
    expect(markup.match(/checked=""/g)).toHaveLength(1)
    expect(markup).toContain(feeText({ processingFeeCents: 175 }))
    expect(render({ hideFee: true })).not.toContain(feeText({ processingFeeCents: 175 }))
  })
})

describe('the callers keep the screens they had', () => {
  const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
  const call = (path: string) => source(path).split('\n').find((l) => l.includes('<PayOptionPicker')) ?? ''

  it('the booking panel and the camp sign-up use the default heading', () => {
    for (const path of ['src/app/(public)/s/[id]/book-panel.tsx', 'src/app/(public)/e/[id]/signup-form.tsx']) {
      expect(call(path), path).not.toContain('title=')
    }
  })

  it('the lesson invite keeps passing its own heading, which this patch does not change', () => {
    expect(call('src/app/(public)/b/[id]/booking-actions.tsx')).toContain('title={invite.payTitle}')
    expect(INVITE_COPY.howPay).toBe('How will you pay?')
    expect(source('backend/app/domains/bookings/service/invite_texts.py')).toContain('"payTitle": INVITE_COPY["howPay"]')
  })

  it('the validation copy and the other payment headings are unchanged', () => {
    const format = source('src/lib/format.ts')
    expect(format).toContain("method_required: 'Choose how you’ll pay.'")
    expect(format).toContain("howPay: 'How will you pay?'")
    expect(format).toContain("title: 'How you get paid'")
    expect(source('src/components/pay-option-picker.tsx').match(/How you’ll pay/g)).toHaveLength(1)
    expect(source('src/components/pay-option-picker.tsx')).not.toContain('How I’ll pay')
  })
})
