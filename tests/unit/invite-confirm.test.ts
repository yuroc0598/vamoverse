import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { InviteConfirmQuestion, joinInviteNames } from '@/components/chat/invite-to'

const render = (patch = {}) => renderToStaticMarkup(createElement(InviteConfirmQuestion, {
  names: 'Maya', classTitle: 'Friday Group', whenLine: 'Fri, Dec 4 · 6–7 PM', placePrice: 'Fremont Tennis Center · $45',
  paysLine: 'Maya accepts and pays.', multi: false, busy: false, onConfirm: vi.fn(), onBack: vi.fn(), ...patch,
}))

describe('the invite confirmation (126)', () => {
  it('asks with the class, the time, the place and price, and who pays', () => {
    const html = render()
    expect(html).toContain('Invite Maya to Friday Group?')
    expect(html).toContain('Fri, Dec 4 · 6–7 PM')
    expect(html).toContain('Fremont Tennis Center · $45')
    expect(html).toContain('Maya accepts and pays.')
    expect(html).toContain('>Send invite<')
    expect(html).toContain('>Back<')
    expect(html).toContain('bg-[#426D57]')
  })

  it('names several children with each on the price and Send invites', () => {
    const html = render({ names: 'Noah and Leo', placePrice: 'Fremont Tennis Center · $45 each', paysLine: 'Dave accepts and pays.', multi: true })
    expect(html).toContain('Invite Noah and Leo to Friday Group?')
    expect(html).toContain('$45 each')
    expect(html).toContain('Dave accepts and pays.')
    expect(html).toContain('>Send invites<')
  })

  it('joins one, two and three names the way the mock reads', () => {
    expect(joinInviteNames(['Maya'])).toBe('Maya')
    expect(joinInviteNames(['Noah', 'Leo'])).toBe('Noah and Leo')
    expect(joinInviteNames(['Noah', 'Leo', 'Mia'])).toBe('Noah, Leo and Mia')
  })
})
