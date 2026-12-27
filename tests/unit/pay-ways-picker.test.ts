import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PayWaysPicker } from '@/components/pay-ways-picker'

function render(props = {}) {
  return renderToStaticMarkup(createElement(PayWaysPicker, {
    options: [
      { method: 'venmo', totalCents: 80000 },
      { method: 'card', totalCents: 82421, feeCents: 2421 },
      { method: 'cash', totalCents: 80000 },
    ],
    prepaid: null,
    playersText: 'Me',
    sentence: 'Free to cancel until it starts.',
    value: 'card',
    onChange: vi.fn(),
    ...props,
  }))
}

describe('pay ways picker', () => {
  it('lists ways with totals, cash at court, and the summary', () => {
    const html = render()
    expect(html).toContain('Venmo · $800')
    expect(html).toContain('Card · $824.21')
    expect(html).toContain('Cash at court · $800')
    expect(html).toContain('>Me<')
    expect(html).toContain('>Card fee<')
    expect(html).toContain('$24.21')
    expect(html).toContain('Free to cancel until it starts.')
  })

  it('sorts a prepaid row first and hides the card fee for it', () => {
    const html = render({ prepaid: { label: 'Use a prepaid lesson (6 left)' }, value: 'prepaid' })
    expect(html.indexOf('Use a prepaid lesson')).toBeGreaterThan(-1)
    expect(html.indexOf('Use a prepaid lesson')).toBeLessThan(html.indexOf('Venmo · $800'))
    expect(html).not.toContain('>Card fee<')
  })
})

describe('saved card label (card ruling)', () => {
  it('names a saved card without digits', () => {
    const html = render({ options: [
      { method: 'card', totalCents: 82421, feeCents: 2421, cardSaved: true },
      { method: 'venmo', totalCents: 80000 },
    ] })
    expect(html).toContain('Saved card · $824.21')
  })
  it('names an unsaved card plainly', () => {
    expect(render()).toContain('Card · $824.21')
  })
})
