import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CalendarContent } from '@/components/calendar-list/calendar-content'
import type { CalendarScope } from '@/lib/calendar-scope'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

describe('chip tap area (flow 264)', () => {
  it('grows the tap area to 44 without changing the look', () => {
    const scope: CalendarScope = { today: '2026-11-30', signature: 'c|', chips: [{ key: 'all', label: 'All', color: 0 }, { key: 'kid0', label: 'Noah', color: 2 }], items: [], empty: null }
    const out = renderToStaticMarkup(createElement(CalendarContent, { frame: { tabs: null }, scope, mode: 'list', zone: 'America/New_York', date: '2026-11-30' }))
    expect(out).toContain('after:h-11')
    expect(out).toContain('min-h-[39px]')
  })
})
