import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TYPE_GLYPH, TYPE_OPTION_DOT, TypeFilterItems, TypeFilterMenu } from '@/components/calendar-type-menu'
import { TYPE_OPTIONS } from '@/lib/calendar-scope'

const selectedOf = (html: string) => [...html.matchAll(/aria-checked="true"/g)].length
const svgCount = (html: string) => [...html.matchAll(/<svg/g)].length

describe('calendar type dropdown (83 A-web)', () => {
  it('carries the six locked options', () => {
    expect(TYPE_OPTIONS.map((o) => o.key)).toEqual(['all', 'private', 'group', 'hitting', 'camp', 'tournament'])
  })
  it('maps every type to a glyph and its calendar colour; All carries none', () => {
    expect(Object.keys(TYPE_GLYPH).sort()).toEqual(['camp', 'group', 'hitting', 'private', 'tournament'])
    expect(TYPE_OPTION_DOT).toMatchObject({
      all: null, private: 'block h-1.5 w-1.5 rounded-full bg-[#1F5FA8]', group: 'block h-1.5 w-1.5 rounded-full bg-[#6B3FA0]',
      hitting: 'block h-1.5 w-1.5 rounded-full bg-[#8A5A00]', camp: 'block h-1.5 w-1.5 rounded-full bg-[#0B6E73]',
      tournament: 'block h-1.5 w-1.5 rounded-full bg-[#93348F]',
    })
  })
  it('renders five coloured glyphs and checks only the selected row', () => {
    const html = renderToStaticMarkup(createElement(TypeFilterItems, { value: 'group', onSelect: () => {} }))
    expect(selectedOf(html)).toBe(1)
    // five type glyphs plus the single selected-row check
    expect(svgCount(html)).toBe(6)
    for (const color of ['text-[#1F5FA8]', 'text-[#6B3FA0]', 'text-[#8A5A00]', 'text-[#0B6E73]', 'text-[#93348F]']) {
      expect(html).toContain(color)
    }
    const groupRow = html.slice(0, html.indexOf('Group lessons'))
    const groupLi = groupRow.slice(groupRow.lastIndexOf('<li'))
    expect(groupLi).toContain('aria-checked="true"')
  })
  it('opens anchored in place: the closed button shows the current selection', () => {
    const all = renderToStaticMarkup(createElement(TypeFilterMenu, { value: 'all', onChange: () => {} }))
    expect(all).toContain('aria-haspopup="menu"')
    expect(all).toContain('All types')
    expect(all).not.toContain('role="menu"')
    const group = renderToStaticMarkup(createElement(TypeFilterMenu, { value: 'group', onChange: () => {} }))
    expect(group).toContain('Group')
  })
  it('the list view no longer mounts a Sheet for the type filter', () => {
    const source = require('node:fs').readFileSync('src/components/calendar-list/calendar-content.tsx', 'utf8') as string
    expect(source).toContain('<TypeFilterMenu value={type} onChange={setType} />')
    expect(source).not.toContain('typeOpen')
    expect(source).not.toContain("from '@/components/sheet'")
  })
})
