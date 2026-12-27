import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { StudentList } from '@/app/(app)/students/student-list'

vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => createElement('img', props) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const people = [
  { playerId: 'p1', name: 'Amy Park', contactName: 'Amy Park', searchUsername: 'amy', fact: 'Next: Mon 4 PM', photoUrl: null, kinds: ['private'] },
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
    expect(html).toContain('Next: Mon 4 PM')
    expect(html).toContain('Last lesson: Nov 12')
    expect(html).not.toContain('No lessons yet')
    expect(html).toContain('href="/people/p1?from=%2Fstudents"')
  })

  it('carries the search into from so Back keeps the text and the list', () => {
    const html = render({ initialQ: '@am' })
    expect(html).toContain('value="@am"')
    expect(html).toContain('from=%2Fstudents%3Fq%3D%2540am')
  })

  it('has a white search field with a leading icon, a clear button, the placeholder Search and a role-specific accessibility label', () => {
    expect(render()).toContain('placeholder="Search"')
    expect(render()).toContain('>Search students<')
    expect(render({ title: 'Players', hitter: true })).toContain('>Search players<')
    expect(render()).toMatch(/role="search"[^>]*>.*lucide-search/)
    expect(render({ initialQ: 'cal' })).toContain('aria-label="Clear search"')
    expect(render()).not.toContain('aria-label="Clear search"')
  })

  it('tabs are All plus only the kinds somebody has, or All and Hitting for a paid hitter', () => {
    const html = render()
    for (const label of ['All', 'Private', 'Groups', 'Camps']) expect(html).toContain(`>${label}<`)
    expect(html).not.toContain('>Hitting<')
    const withHitting = render({ people: [...people, { playerId: 'p4', name: 'Gil Ray', contactName: 'Gil Ray', searchUsername: 'gil', fact: null, photoUrl: null, kinds: ['hitting'] }] })
    expect(withHitting).toContain('>Hitting<')
    const hitting = render({ title: 'Players', hitter: true })
    expect(hitting).toContain('>All<')
    expect(hitting).toContain('>Hitting<')
    expect(hitting).not.toContain('>Private<')
    expect(hitting).not.toContain('>Camps<')
  })

  it('links Message all students, the rows and Import contacts, in that order', () => {
    const html = render()
    expect(html).toContain('>Message all students<')
    expect(html).toContain('href="/messages/students"')
    expect(html).toContain('>Import contacts<')
    expect(html).toContain('href="/students/import"')
    expect(html.indexOf('Message all students')).toBeLessThan(html.indexOf('Amy Park'))
    expect(html.indexOf('Dan Roe')).toBeLessThan(html.indexOf('Import contacts'))
    expect(render({ title: 'Players', hitter: true })).toContain('>Message all players<')
  })

  it('shows every row with a round photo, name, fact and chevron', () => {
    const html = render()
    expect(html).toContain('width:36px;height:36px')
    expect(html).toContain('rounded-full')
    expect(html).not.toContain('border-radius:7px')
    expect(html).toContain('lucide-chevron-right')
  })

  it('says No matches and nothing else when the search or tabs leave nothing', () => {
    const html = render({ initialQ: 'zzz' })
    expect(html).toContain('No matches.')
    expect(html).not.toContain('Amy Park')
    expect(html).not.toContain('Message all students')
    expect(html).not.toContain('Import contacts')
    expect(html).not.toContain('<ul')
  })

  it('says No students yet or No players yet for an empty roster, with Import contacts but no search, tabs or message row', () => {
    expect(render({ people: [] })).toContain('No students yet.')
    expect(render({ people: [], title: 'Players', hitter: true })).toContain('No players yet.')
    expect(render({ people: [] })).not.toContain('<ul')
    expect(render({ people: [] })).toContain('href="/students/import"')
    expect(render({ people: [] })).not.toContain('Message all students')
    expect(render({ people: [] })).not.toContain('role="search"')
    expect(render({ people: [] })).not.toContain('>All<')
  })

  it('icons and words follow the mock: a cap for Message all students, two people for players and Import, 17px names in #1D2124 and a 14px grey line', () => {
    const html = render()
    expect(html).toContain('lucide-graduation-cap')
    expect(html).not.toContain('lucide-megaphone')
    expect(html).toContain('text-[17px] text-[#1D2124]')
    expect(html).toContain('text-sm text-[#646B6F]')
    const hitting = render({ title: 'Players', hitter: true })
    expect(hitting).not.toContain('lucide-graduation-cap')
    expect(hitting.match(/lucide-users/g)).toHaveLength(2)
    expect(html).toContain('lucide-users')
  })
})

describe('Students search persists', () => {
  it('starts filtered when the page hands it a query', () => {
    const html = render({ initialQ: 'cal' })
    expect(html).toContain('value="cal"')
    expect(html).toContain('Cal Ito')
    expect(html).not.toContain('Amy Park')
    expect(html).not.toContain('Dan Roe')
  })
})
