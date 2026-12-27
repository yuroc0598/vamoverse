import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CancelRulesForm } from '@/app/(app)/me/cancel-rules/cancel-rules-form'
import { cancelExample } from '@/lib/cancel-example'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

describe('the cancel example follows the choices', () => {
  it('names the free-until date and the late price for 24 hours Full', () => {
    expect(cancelExample(24, 100, 'lesson')).toBe('Example: a Wed, Dec 2, 3 PM lesson is free to cancel until Tue, Dec 1 at 3 PM. After that the player pays the full price.')
  })

  it('names the free-until date and half the price for 48 hours Half', () => {
    expect(cancelExample(48, 50, 'lesson')).toBe('Example: a Wed, Dec 2, 3 PM lesson is free to cancel until Mon, Nov 30 at 3 PM. After that the player pays half the price.')
  })

  it('says free until it starts when the late fee is Nothing or the window is Any time', () => {
    expect(cancelExample(24, 0, 'lesson')).toBe('Example: a Wed, Dec 2, 3 PM lesson is free to cancel until it starts.')
    expect(cancelExample(0, 100, 'lesson')).toBe('Example: a Wed, Dec 2, 3 PM lesson is free to cancel until it starts.')
  })

  it('says session for a paid hitter and keeps the player line', () => {
    expect(cancelExample(24, 100, 'session')).toBe('Example: a Wed, Dec 2, 3 PM session is free to cancel until Tue, Dec 1 at 3 PM. After that the player pays the full price.')
  })

  it('spells out legacy percentages', () => {
    expect(cancelExample(24, 25, 'lesson')).toContain('pays 25% of the price.')
  })
})

describe('the cancel rules are three tap-to-save check lists', () => {
  const html = (rules = { cancelWindowHours: 24, lateCancelFeePct: 100, noShowFeePct: 50 }) =>
    renderToStaticMarkup(createElement(CancelRulesForm, { rules, noun: 'lesson' }))

  it('lists Free until, Late fee and No-show with the new choices checked', () => {
    const m = html()
    for (const title of ['Free until', 'Late fee', 'No-show']) expect(m).toContain(`aria-label="${title}"`)
    for (const label of ['12 hours', '24 hours', '48 hours', 'Nothing', 'Half', 'Full']) expect(m).toContain(`>${label}<`)
    expect(m.match(/lucide-check/g)).toHaveLength(3)
    expect(m).not.toContain('>Save<')
    expect(m).not.toContain('type="submit"')
  })

  it('keeps a legacy value as its own checked row until the coach picks another', () => {
    const m = html({ cancelWindowHours: 72, lateCancelFeePct: 25, noShowFeePct: 0 })
    expect(m).toContain('>72 hours<')
    expect(m).toContain('>25%<')
    expect(m.match(/lucide-check/g)).toHaveLength(3)
    expect(html({ cancelWindowHours: 0, lateCancelFeePct: 100, noShowFeePct: 100 })).toContain('>Any time before start<')
  })

  it('shows the example for the current choices', () => {
    expect(html()).toContain('Example: a Wed, Dec 2, 3 PM lesson is free to cancel until Tue, Dec 1 at 3 PM.')
  })
})
