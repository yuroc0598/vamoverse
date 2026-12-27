import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { GapWheels, gapAfter, gapText } from '@/app/(app)/settings/coaching/gap/gap-wheels'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

describe('the gap card and line', () => {
  it('shows None with the free line, or the hours and minutes with the 4 PM line', () => {
    expect(gapText(0)).toBe('None')
    expect(gapText(95)).toBe('1 h 35 min')
    expect(gapText(15)).toBe('15 min')
    expect(gapText(60)).toBe('1 h')
    expect(gapAfter(0, false)).toBe('Lessons can follow each other without a break.')
    expect(gapAfter(95, false)).toBe('After a lesson that ends at 4 PM, the next one can start at 5:35 PM. Bookings you already have don’t change.')
    expect(gapAfter(0, true)).toBe('Sessions can follow each other without a break.')
    expect(gapAfter(95, true)).toContain('After a session that ends at 4 PM')
  })
})

describe('the two wheels', () => {
  const html = (gapMinutes = 95) =>
    renderToStaticMarkup(createElement(GapWheels, { initial: { gapMinutes, revision: 1 }, today: '2026-12-24', chatBoundary: null, session: false }))

  it('shows one card with the time and both wheels, numbers with units and one grey bar behind the picked row', () => {
    const m = html()
    expect(m).toContain('>1 h 35 min<')
    expect(m).toContain('aria-label="Hours"')
    expect(m).toContain('aria-label="Minutes"')
    for (const n of ['0 h', '1 h', '2 h']) expect(m).toContain(`>${n}<`)
    for (const n of ['0 min', '5 min', '30 min', '55 min']) expect(m).toContain(`>${n}<`)
    expect(m).toContain('top-[72px] z-0 h-9 rounded-lg bg-[#EEF1F0]')
    expect(m).toContain('h-[72px]')
    expect(m).not.toContain('>Save<')
    expect(m).not.toContain('type="submit"')
    expect(m.match(/aria-selected="true"/g)).toHaveLength(2)
  })

  it('caps the longest time at 2 h 55 min', () => {
    const m = html(175)
    expect(m).toContain('>2 h 55 min<')
    expect(m).not.toContain('>3<')
    expect(m).not.toContain('>60<')
  })
})
