import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FiltersDisclosure, FindTabs, playerFilterCount, sessionFilterCount } from '@/components/find/find-parts'

describe('Find compact header (build 83 E)', () => {
  it('renders sessions/players as compact tabs beside the title', () => {
    const html = renderToStaticMarkup(createElement(FindTabs, { side: 'sessions', onSide: () => {} }))
    expect(html).toContain('role="tablist"')
    expect(html).toContain('role="tab"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('Sessions')
    expect(html).toContain('Players')
    // tap height ≥ 44 with a ~34 visual core
    expect(html).toContain('min-h-11')
    expect(html).toContain('h-[34px]')
  })

  it('keeps arrow-key tab semantics', () => {
    const html = renderToStaticMarkup(createElement(FindTabs, { side: 'players', onSide: () => {} }))
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('aria-controls="find-panel"')
  })

  it('counts applied filters per side', () => {
    expect(sessionFilterCount({ what: 'all', childId: null, audience: null, anyLevel: false, day: null, time: null, max: null })).toBe(0)
    expect(sessionFilterCount({ what: 'camp', childId: 'c1', audience: null, anyLevel: true, day: 6, time: 'evening', max: 60 })).toBe(6)
    expect(playerFilterCount({ role: null, level: null, area: null })).toBe(0)
    expect(playerFilterCount({ role: 'coach', level: null, area: 'Fremont' })).toBe(2)
  })

  it('starts collapsed on fresh entry with no badge', () => {
    const html = renderToStaticMarkup(createElement(FiltersDisclosure, { open: false, count: 0, onToggle: () => {}, children: 'rows' }))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('>Filters<')
    expect(html).not.toContain('>rows<')
  })

  it('opens a restored entry and badges the applied count', () => {
    const html = renderToStaticMarkup(createElement(FiltersDisclosure, { open: true, count: 3, onToggle: () => {}, children: 'rows' }))
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('Filters · 3')
    expect(html).toContain('>rows<')
  })
})
