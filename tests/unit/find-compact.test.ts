import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FiltersToggle, FindTabs, MoreMenu, playerFilterCount, sessionFilterCount, WhatChips, WhoRow } from '@/components/find/find-parts'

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

  it('counts the hidden filters only: the always-visible What and Role chips are never badged, and My level counts only once picked', () => {
    expect(sessionFilterCount({ childId: null, audience: null, anyLevel: true, dateFrom: null, time: null, max: null })).toBe(0)
    expect(sessionFilterCount({ childId: 'c1', audience: null, anyLevel: false, dateFrom: '2026-12-16', time: 'evening', max: 60 })).toBe(5)
    expect(playerFilterCount({ level: null, area: null })).toBe(0)
    expect(playerFilterCount({ level: null, area: 'Fremont' })).toBe(1)
  })

  it('starts collapsed on fresh entry with no badge, as a mint pill in a 44px tap area', () => {
    const html = renderToStaticMarkup(createElement(FiltersToggle, { open: false, count: 0, onToggle: () => {} }))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('>Filters<')
    expect(html).toContain('lucide-sliders-horizontal')
    expect(html).toContain('min-h-11')
    expect(html).toContain('bg-white/[0.74]')
  })

  it('badges the applied count while closed and reads Done while open', () => {
    const closed = renderToStaticMarkup(createElement(FiltersToggle, { open: false, count: 3, onToggle: () => {} }))
    expect(closed).toContain('Filters · 3')
    const html = renderToStaticMarkup(createElement(FiltersToggle, { open: true, count: 3, onToggle: () => {} }))
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('>Done<')
  })

  it('shows What as chips plus a closed More menu, with the picked one in the mint pill; on a phone Paid hitting moves into More', () => {
    const html = renderToStaticMarkup(createElement(WhatChips, { value: 'group', onPick: () => {} }))
    for (const label of ['All', 'Private', 'Group', 'Paid hitting', 'More']) expect(html).toContain(`>${label}<`)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('role="menu"')
    expect(html).toContain('hidden md:contents')
    expect(html).toContain('md:hidden')
    expect(html).toContain('hidden md:block')
    const picked = [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*><span[^>]*>([^<]*)</g)]
    expect(picked.find((p) => p[2] === 'Group')?.[1]).toBe('true')
    expect(picked.find((p) => p[2] === 'All')?.[1]).toBe('false')
    const more = renderToStaticMarkup(createElement(WhatChips, { value: 'camp', onPick: () => {} }))
    const morePill = more.match(/aria-haspopup="menu"[^>]*><span class="([^"]*)"/)?.[1] ?? ''
    expect(morePill).toContain('bg-[#456E59]')
  })

  it('opens More as a menu of Camps and Tournaments with a check on the picked one', () => {
    const html = renderToStaticMarkup(createElement(MoreMenu, {
      options: [{ key: 'camp', label: 'Camps' }, { key: 'tournament', label: 'Tournaments' }], value: 'camp', onPick: () => {}, initialOpen: true,
    }))
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('role="menu"')
    expect(html).toContain('>Camps<')
    expect(html).toContain('>Tournaments<')
    expect(html).toMatch(/aria-checked="true"[^>]*>[\s\S]*?Camps/)
    expect(html).toContain('lucide-check')
  })

  it('reuses the same menu for plain strings, with the picked one minted and the wrapper classed', () => {
    const html = renderToStaticMarkup(createElement(MoreMenu, {
      options: [{ key: 'Oakland', label: 'Oakland' }], value: 'Oakland', onPick: () => {}, className: 'md:hidden',
    }))
    expect(html).toContain('md:hidden')
    const pill = html.match(/aria-haspopup="menu"[^>]*><span class="([^"]*)"/)?.[1] ?? ''
    expect(pill).toContain('bg-[#456E59]')
  })
})

describe('Find Who row (UX review 1)', () => {
  const kids = [{ id: 'ply_noah', name: 'Noah', level: 'UTR 4.5', photoUrl: null }, { id: 'ply_leo', name: 'Leo', level: null, photoUrl: null }]

  it('reads Who in bold, then Me, then one photo and name per child', () => {
    const html = renderToStaticMarkup(createElement(WhoRow, { kids, meOnly: false, childId: null, onMe: () => {}, onChild: () => {} }))
    expect(html).toContain('role="group"')
    expect(html).toContain('>Who<')
    expect(html).toContain('font-bold')
    expect(html).toContain('>Me<')
    expect(html).toContain('>Noah<')
    expect(html).toContain('>Leo<')
    expect(html).not.toContain('bg-[#456E59]')
  })

  it('pills only the picked one and leaves the rest as photo and name', () => {
    const html = renderToStaticMarkup(createElement(WhoRow, { kids, meOnly: false, childId: 'ply_noah', onMe: () => {}, onChild: () => {} }))
    const pressed = [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"/g)].map((m) => m[1])
    expect(pressed).toEqual(['false', 'true', 'false'])
    expect(html).toContain('bg-[#456E59]')
    const me = renderToStaticMarkup(createElement(WhoRow, { kids, meOnly: true, childId: null, onMe: () => {}, onChild: () => {} }))
    expect([...me.matchAll(/<button[^>]*aria-pressed="(true|false)"/g)].map((m) => m[1])).toEqual(['true', 'false', 'false'])
  })
})
