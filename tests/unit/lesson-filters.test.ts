import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { filterByType, filterByYear, LESSON_FILTER_COPY, LESSON_TYPE_CHIPS, pastYears } from '@/lib/lesson-filters'

const forced = vi.hoisted(() => ({ value: undefined as unknown }))
vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react')
  return { ...actual, useState: (initial: unknown) => [forced.value === undefined ? initial : forced.value, () => {}] }
})
const { CurrentLessons, PastLessons } = await import('@/components/lesson-filter-lists')

const row = (key: string, lessonType: 'private' | 'group' | 'camps' | null) => ({ key, lessonType, node: createElement('li', { key }, `row:${key}`) })
const past = (key: string, startYear: number | null) => ({ key, startYear, node: createElement('li', { key }, `past:${key}`) })
const html = (el: React.ReactElement, state: unknown) => { forced.value = state; const out = renderToStaticMarkup(el); forced.value = undefined; return out }
const pressed = (m: string) => [...m.matchAll(/aria-pressed="true"[^>]*>([^<]*)</g)].map((x) => x[1])

describe('Lessons type and year filters', () => {
  const current = [row('a', 'private'), row('b', 'group'), row('c', 'camps'), row('d', 'camps'), row('e', null)]

  it('has exactly the r5 labels and groups, with All first', () => {
    expect(LESSON_TYPE_CHIPS.map((c) => [c.key, c.label])).toEqual([['all', 'All'], ['private', 'Private'], ['group', 'Group'], ['camps', 'Camps & events']])
    expect(LESSON_FILTER_COPY).toMatchObject({ currentGroup: 'Current lesson type', pastGroup: 'Past lesson year', noCurrent: 'No current lessons in this filter.', noPast: 'No past lessons in this year.' })
  })

  it('filters Current by the actual type, and All keeps every row including unclassified ones', () => {
    expect(filterByType(current, 'private').map((r) => r.key)).toEqual(['a'])
    expect(filterByType(current, 'group').map((r) => r.key)).toEqual(['b'])
    expect(filterByType(current, 'camps').map((r) => r.key)).toEqual(['c', 'd'])
    expect(filterByType(current, 'all').map((r) => r.key)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('lists Past years newest first from the real start years, once each, and leaves a year-less row only under All', () => {
    const rows = [past('x', 2025), past('y', 2026), past('z', 2025), past('n', null)]
    expect(pastYears(rows)).toEqual([2026, 2025])
    expect(filterByYear(rows, 2025).map((r) => r.key)).toEqual(['x', 'z'])
    expect(filterByYear(rows, 2026).map((r) => r.key)).toEqual(['y'])
    expect(filterByYear(rows, 'all').map((r) => r.key)).toEqual(['x', 'y', 'z', 'n'])
    expect(pastYears([])).toEqual([])
  })

  it('renders Current with All pressed and every row, a chip filter with its rows only, and an empty state instead of falling back to All', () => {
    const all = html(createElement(CurrentLessons, { title: 'Current', rows: current }), 'all')
    expect(all).toContain('aria-label="Current lesson type"')
    expect(pressed(all)).toEqual(['All'])
    expect((all.match(/row:/g) ?? []).length).toBe(5)
    expect(all.indexOf('>All<')).toBeLessThan(all.indexOf('>Private<'))
    expect(all.indexOf('>Group<')).toBeLessThan(all.indexOf('>Camps &amp; events<'))
    const camps = html(createElement(CurrentLessons, { title: 'Current', rows: current }), 'camps')
    expect(pressed(camps)).toEqual(['Camps &amp; events'])
    expect(camps).toContain('row:c')
    expect(camps).toContain('row:d')
    expect(camps).not.toContain('row:a')
    const none = html(createElement(CurrentLessons, { title: 'Current', rows: [row('a', 'private')] }), 'group')
    expect(none).toContain('No current lessons in this filter.')
    expect(none).not.toContain('row:a')
    expect(none).toContain('>All<')
    expect(pressed(none)).toEqual(['Group'])
    expect(none).not.toContain('<ul')
  })

  it('renders Past with All plus the actual years, newest first, filtered rows, and an empty state for a year with none', () => {
    const rows = [past('x', 2025), past('y', 2026), past('z', 2025)]
    const all = html(createElement(PastLessons, { title: 'Past', rows }), 'all')
    expect(all).toContain('aria-label="Past lesson year"')
    expect(pressed(all)).toEqual(['All'])
    expect(all.indexOf('>All<')).toBeLessThan(all.indexOf('>2026<'))
    expect(all.indexOf('>2026<')).toBeLessThan(all.indexOf('>2025<'))
    expect((all.match(/past:/g) ?? []).length).toBe(3)
    const y2025 = html(createElement(PastLessons, { title: 'Past', rows }), 2025)
    expect(pressed(y2025)).toEqual(['2025'])
    expect((y2025.match(/past:/g) ?? []).length).toBe(2)
    expect(y2025).not.toContain('past:y')
    const empty = html(createElement(PastLessons, { title: 'Past', rows: [past('y', 2026)] }), 2024)
    expect(empty).toContain('No past lessons in this year.')
    expect(empty).not.toContain('past:y')
  })
})
