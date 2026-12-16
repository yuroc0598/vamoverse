import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { StudentList } from '@/app/(app)/students/student-list'

vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => createElement('img', props) }))

const people = [
  { playerId: 'p1', name: 'Amy Park', contactName: 'Amy Park', searchUsername: 'amy', fact: 'Next: Mon 4:00 PM', photoUrl: null, kinds: ['private'] },
  { playerId: 'p2', name: 'Cal Ito', contactName: 'Cal Ito', searchUsername: 'cal', fact: 'Last lesson: Nov 12', photoUrl: null, kinds: ['group', 'camp'] },
  { playerId: 'p3', name: 'Dan Roe', contactName: 'Dan Roe', searchUsername: 'dan', fact: null, photoUrl: null, kinds: [] },
]
const render = (props: Partial<Parameters<typeof StudentList>[0]> = {}) => renderToStaticMarkup(createElement(StudentList, { title: 'Students', hitter: false, people, ...props }))

describe('Students and Players list', () => {
  it('is one list in the given order with no Current or Past split', () => {
    const html = render()
    expect(html).not.toContain('>Current<')
    expect(html).not.toContain('>Past<')
    expect(html.indexOf('Amy Park')).toBeLessThan(html.indexOf('Cal Ito'))
    expect(html.indexOf('Cal Ito')).toBeLessThan(html.indexOf('Dan Roe'))
    expect((html.match(/<ul/g) ?? []).length).toBe(1)
  })

  it('shows the fact line only when there is a date, and opens the existing person page', () => {
    const html = render()
    expect(html).toContain('Next: Mon 4:00 PM')
    expect(html).toContain('Last lesson: Nov 12')
    expect(html).not.toContain('No lessons yet')
    expect(html).toContain('href="/people/p1?from=%2Fstudents"')
  })

  it('has a leading search icon, the placeholder Search and a role-specific accessibility label', () => {
    expect(render()).toContain('placeholder="Search"')
    expect(render()).toContain('>Search students<')
    expect(render({ title: 'Players', hitter: true })).toContain('>Search players<')
    expect(render()).toMatch(/role="search"[^>]*>.*lucide-search/)
  })

  it('has a Back chevron to Me and a compact title', () => {
    const html = render()
    expect(html).toMatch(/<a aria-label="Me"[^>]*href="\/me"/)
    expect(html).toContain('text-[17px] font-bold')
  })

  it('says No students yet or No players yet for an empty roster', () => {
    expect(render({ people: [] })).toContain('No students yet.')
    expect(render({ people: [], title: 'Players', hitter: true })).toContain('No players yet.')
    expect(render({ people: [] })).not.toContain('<ul')
  })
})

describe('Players (paid hitter) row presentation', () => {
  const withPhoto = [{ ...people[0], photoUrl: '/api/photos/pho_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, people[1], people[2]]
  const rows = (html: string) => [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1])
  const avatar = (row: string) => row.match(/<(?:img|span aria-hidden)[^>]*>/)![0]

  it('gives a hitter row a 36px tile with 7px corners for both the authorized photo and the initials, never a circle', () => {
    for (const row of rows(render({ title: 'Players', hitter: true, people: withPhoto }))) {
      const tile = avatar(row)
      expect(tile).toContain('width:36px;height:36px;border-radius:7px')
      expect(tile).not.toContain('rounded-full')
    }
    const photo = avatar(rows(render({ title: 'Players', hitter: true, people: withPhoto }))[0])
    expect(photo.startsWith('<img')).toBe(true)
    expect(photo).toContain('src="/api/photos/pho_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"')
    expect(avatar(rows(render({ title: 'Players', hitter: true, people: withPhoto }))[1]).startsWith('<span')).toBe(true)
  })

  it('insets a hitter row 14px so the tile, the text and the divider line up with the frozen row (14 + 36 + 12 = the 62px divider inset)', () => {
    const html = render({ title: 'Players', hitter: true })
    expect(html).toContain('pl-[14px] pr-1')
    expect(html).not.toContain('px-1 py-2')
    expect(html).toContain('gap-3')
    expect(html).toContain('after:left-[62px]')
    expect(html).toContain('after:right-0')
    expect(html).toContain('min-h-[60px]')
  })

  it('leaves the Students row exactly as it was: same row classes, circular tiles, no corner style', () => {
    const html = render()
    expect(html).toContain('flex min-h-[60px] w-full items-center gap-3 px-1 py-2 text-left hover:bg-[#f9f9fa] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500')
    expect(html).not.toContain('pl-[14px]')
    expect(html).not.toContain('border-radius')
    for (const row of rows(render({ people: withPhoto }))) {
      expect(avatar(row)).toContain('rounded-full')
      expect(avatar(row)).toContain('width:36px;height:36px')
    }
    expect(avatar(rows(render({ people: withPhoto }))[0]).startsWith('<img')).toBe(true)
  })

  it('differs from Students only in the hitter tile corners and row inset: same people, order, facts, links, search, divider and chevron', () => {
    const students = render({ title: 'Roster', people: withPhoto })
    const hitters = render({ title: 'Roster', hitter: true, people: withPhoto })
    const normalized = hitters
      .replace(/ pl-\[14px\] pr-1 /g, ' px-1 ')
      .replace(/;border-radius:7px/g, '')
      .replace(/(<(?:img|span aria-hidden)[^>]*class=")([^"]*)/g, (_m, head, cls: string) => `${head}${cls.includes('rounded-full') ? cls : `${cls} rounded-full`}`)
      .replace('>Search players<', '>Search students<')
    const flat = (html: string) => html.replace(/ class="([^"]*)"/g, (_m, c: string) => ` class="${c.split(/\s+/).sort().join(' ')}"`)
    expect(flat(normalized)).toBe(flat(students))
    expect(rows(hitters).map((r) => r.match(/href="([^"]+)"/)![1])).toEqual(rows(students).map((r) => r.match(/href="([^"]+)"/)![1]))
  })
})

describe('Students kind chips (77-5)', () => {
  it('shows All plus only the offered kinds, within a 402pt scrollable row', () => {
    const html = render()
    expect(html).toContain('>All<')
    expect(html).toContain('>Private<')
    expect(html).toContain('>Groups<')
    expect(html).toContain('>Camps<')
    expect(html).not.toContain('>Hitting<')
    expect(html).toContain('max-w-[402px]')
    expect(html).toContain('aria-label="Filter by type"')
  })

  it('shows no chip row when nobody has kinds', () => {
    const html = render({ people: people.map((p) => ({ ...p, kinds: [] })) })
    expect(html).not.toContain('Filter by type')
  })
})
