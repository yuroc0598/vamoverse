import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PinBar } from '@/components/chat/pin-bar'
import { PinsProvider } from '@/components/chat/pins-context'
import type { PinItem } from '@/lib/group-pins'

const pin = (id: string, text: string): PinItem => ({
  id, kind: 'message', label: 'Pinned', text, sentAt: new Date('2026-12-14T18:00:00Z'),
  author: { label: 'Alex Rivera', photoUrl: null, coach: true, shownAs: 'real' },
  jump: { messageId: `m-${id}` },
})

function render(items: PinItem[]) {
  const props = { initial: { items, next: null }, canPin: false } as Parameters<typeof PinsProvider>[0]
  props.children = createElement(PinBar, { timeZone: 'UTC' })
  return renderToStaticMarkup(createElement(PinsProvider, props))
}

describe('Pin bar prev/next (build 83 F)', () => {
  it('renders nothing without pins', () => {
    expect(render([])).toBe('')
  })
  it('shows previous and next with position, previous disabled first', () => {
    const html = render([pin('p1', 'First'), pin('p2', 'Second')])
    expect(html).toContain('aria-label="Previous pin"')
    expect(html).toContain('aria-label="Next pin"')
    expect(html).toContain('1 of 2 ›')
    expect(html).toContain('disabled')
  })
  it('shows a single pin with no navigation', () => {
    const html = render([pin('p1', 'Only')])
    expect(html).toContain('Only')
    expect(html).not.toContain('aria-label="Previous pin"')
    expect(html).not.toContain('aria-label="Next pin"')
  })
})
