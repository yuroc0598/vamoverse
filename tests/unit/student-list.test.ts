import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { StudentList } from '@/app/(app)/students/student-list'

vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => createElement('img', props) }))

const people = [
  { playerId: 'p1', name: 'Amy Park', contactName: 'Amy Park', searchUsername: 'amy', fact: 'Next: Mon 4:00 PM', photoUrl: null },
  { playerId: 'p2', name: 'Cal Ito', contactName: 'Cal Ito', searchUsername: 'cal', fact: 'Last lesson: Nov 12', photoUrl: null },
  { playerId: 'p3', name: 'Dan Roe', contactName: 'Dan Roe', searchUsername: 'dan', fact: null, photoUrl: null },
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
