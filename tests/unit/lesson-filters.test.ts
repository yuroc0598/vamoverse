import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { filterByType, filterByYear, lessonsBack, lessonsHref, LESSON_FILTER_COPY, LESSON_TYPE_CHIPS, parseTypeFilter, parseYearFilter, pastYears, validLessonsOrigin } from '@/lib/lesson-filters'

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
const { CurrentLessons, PastLessons } = await import('@/components/lesson-filter-lists')
const { Chip } = await import('@/components/find/find-parts')

const row = (key: string, lessonType: 'private' | 'group' | 'camps' | null) => ({ key, lessonType, node: createElement('li', { key }, `row:${key}`) })
const past = (key: string, startYear: number | null) => ({ key, startYear, node: createElement('li', { key }, `past:${key}`) })
const pressed = (m: string) => [...m.matchAll(/aria-pressed="true"[^>]*>([^<]*)</g)].map((x) => x[1])

type El = ReactElement<{ children?: unknown; label?: string; onPick?: () => void }>
function chips(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => chips(n, out))
  else if (node && typeof node === 'object' && 'props' in (node as object)) {
    const el = node as El
    if (el.type === Chip) out.push(el)
    chips(el.props?.children, out)
  }
  return out
}
const pick = (tree: unknown, label: string) => { router.replace.mockClear(); chips(tree).find((c) => c.props.label === label)!.props.onPick!(); return router.replace.mock.calls[0] }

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

  it('renders Current from the route selection: All pressed with every row, a chip with its rows only, and an empty state instead of a fallback to All', () => {
    const all = renderToStaticMarkup(createElement(CurrentLessons, { title: 'Current', rows: current, type: 'all', year: 'all' }))
    expect(all).toContain('aria-label="Current lesson type"')
    expect(pressed(all)).toEqual(['All'])
    expect((all.match(/row:/g) ?? []).length).toBe(5)
    expect(all.indexOf('>All<')).toBeLessThan(all.indexOf('>Private<'))
    expect(all.indexOf('>Group<')).toBeLessThan(all.indexOf('>Camps &amp; events<'))
    const camps = renderToStaticMarkup(createElement(CurrentLessons, { title: 'Current', rows: current, type: 'camps', year: 'all' }))
    expect(pressed(camps)).toEqual(['Camps &amp; events'])
    expect(camps).toContain('row:c')
    expect(camps).toContain('row:d')
    expect(camps).not.toContain('row:a')
    const none = renderToStaticMarkup(createElement(CurrentLessons, { title: 'Current', rows: [row('a', 'private')], type: 'group', year: 'all' }))
    expect(none).toContain('No current lessons in this filter.')
    expect(none).not.toContain('row:a')
    expect(none).toContain('>All<')
    expect(pressed(none)).toEqual(['Group'])
    expect(none).not.toContain('<ul')
  })

  it('renders Past from the route selection with All plus the actual years, newest first, and an empty state for a year with none', () => {
    const rows = [past('x', 2025), past('y', 2026), past('z', 2025)]
    const all = renderToStaticMarkup(createElement(PastLessons, { title: 'Past', rows, type: 'all', year: 'all' }))
    expect(all).toContain('aria-label="Past lesson year"')
    expect(pressed(all)).toEqual(['All'])
    expect(all.indexOf('>All<')).toBeLessThan(all.indexOf('>2026<'))
    expect(all.indexOf('>2026<')).toBeLessThan(all.indexOf('>2025<'))
    expect((all.match(/past:/g) ?? []).length).toBe(3)
    const y2025 = renderToStaticMarkup(createElement(PastLessons, { title: 'Past', rows, type: 'all', year: 2025 }))
    expect(pressed(y2025)).toEqual(['2025'])
    expect((y2025.match(/past:/g) ?? []).length).toBe(2)
    expect(y2025).not.toContain('past:y')
    const empty = renderToStaticMarkup(createElement(PastLessons, { title: 'Past', rows: [past('y', 2026)], type: 'all', year: 2024 }))
    expect(empty).toContain('No past lessons in this year.')
    expect(empty).not.toContain('past:y')
  })

  it('writes both selections into the route when a chip is tapped, each independent of the other', () => {
    const currentTree = CurrentLessons({ title: 'Current', rows: current, type: 'group', year: 2025 })
    expect(pick(currentTree, 'Camps & events')).toEqual(['/lessons?type=camps&year=2025', { scroll: false }])
    expect(pick(currentTree, 'All')).toEqual(['/lessons?year=2025', { scroll: false }])
    const pastTree = PastLessons({ title: 'Past', rows: [past('x', 2025), past('y', 2026)], type: 'group', year: 2025 })
    expect(pick(pastTree, '2026')).toEqual(['/lessons?type=group&year=2026', { scroll: false }])
    expect(pick(pastTree, 'All')).toEqual(['/lessons?type=group', { scroll: false }])
  })
})

describe('the Lessons route context', () => {
  it('validates type and year, with an eligible-year fallback to All', () => {
    expect(parseTypeFilter('group')).toBe('group')
    expect(parseTypeFilter('camps')).toBe('camps')
    for (const bad of ['', 'hitting', 'GROUP', ['group'], undefined, null, 5, '__proto__']) expect(parseTypeFilter(bad)).toBe('all')
    expect(parseYearFilter('2025', [2026, 2025])).toBe(2025)
    expect(parseYearFilter('2024', [2026, 2025])).toBe('all')
    for (const bad of ['', '25', '20250', '2025x', '+2025', ['2025'], undefined, null, 2025]) expect(parseYearFilter(bad, [2026, 2025])).toBe('all')
    expect(parseYearFilter('2025', [])).toBe('all')
  })

  it('builds a canonical Lessons href, leaving the defaults out', () => {
    expect(lessonsHref({ type: 'all', year: 'all' })).toBe('/lessons')
    expect(lessonsHref({ type: 'group', year: 'all' })).toBe('/lessons?type=group')
    expect(lessonsHref({ type: 'all', year: 2025 })).toBe('/lessons?year=2025')
    expect(lessonsHref({ type: 'camps', year: 2026 })).toBe('/lessons?type=camps&year=2026')
  })

  it('rebuilds a Lessons origin from the validated pieces only and never returns an arbitrary return', () => {
    expect(validLessonsOrigin('/lessons?type=group&year=2025')).toBe('/lessons?type=group&year=2025')
    expect(validLessonsOrigin('/lessons?type=group&year=2025&evil=1&next=https%3A%2F%2Fx.example')).toBe('/lessons?type=group&year=2025')
    expect(validLessonsOrigin('/lessons?type=hitting&year=abcd')).toBe('/lessons')
    expect(validLessonsOrigin('/lessons#frag')).toBe('/lessons')
    expect(validLessonsOrigin(`/lessons?x=${'y'.repeat(300)}`)).toBe('/lessons')
    for (const bad of ['/lessons/new', '/lessonsx', '//evil.example/lessons', 'https://evil.example/lessons', '/hitting', '/money', '', undefined, null]) expect(validLessonsOrigin(bad as string | undefined)).toBeNull()
    expect(lessonsBack('/lessons?type=camps&year=2026&evil=1')).toEqual({ href: '/lessons?type=camps&year=2026', label: 'Lessons' })
    for (const other of [undefined, '', '/money', '//evil.example', 'https://evil.example', '/lessons/new', `/lessons?${'a=1&'.repeat(100)}`]) {
      const back = lessonsBack(other as string | undefined)
      expect(back.label).toBe('Lessons')
      expect(back.href.startsWith('/lessons') && !back.href.includes('evil') && !back.href.includes('a=1')).toBe(true)
      expect(back.href).toBe('/lessons')
    }
  })
})
