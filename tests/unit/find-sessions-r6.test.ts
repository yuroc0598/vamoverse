import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionRows } from '@/components/find/find-parts'
import { FindScreen } from '@/components/find/find-screen'
import { clearFind, holdFind } from '@/lib/find-memory'
import { EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, type FindCard } from '@/lib/find-r4'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
afterEach(clearFind)

const card = (over: Partial<Record<keyof FindCard, unknown>>): FindCard => ({
  title: 'Beginner Adults', providerName: 'Alex Rivera', providerPhotoUrl: null, typeText: 'Group lesson · weekly · up to 6 players', lessonKind: 'group',
  occurrenceText: null, rangeText: 'Thursdays 6–7 PM', whenText: 'Thursdays', levelText: 'UTR 3–4', spotsText: '1 spot left', priceText: '$40', availability: 'open',
  needsOk: null, kidsOnly: false, target: { kind: 'session', id: 'ses_abc123' }, ...over,
}) as unknown as FindCard

describe('Find Sessions rows and option sheets follow approved r6 p. 11', () => {
  it('a linked session row carries one decorative chevron after the text, on the readable secondary colour', () => {
    const html = renderToStaticMarkup(createElement(SessionRows, { cards: [card({})] }))
    expect(html).toContain('href="/s/ses_abc123?from=%2Ffind"')
    expect(html.match(/<svg/g)).toHaveLength(1)
    expect(html).toMatch(/<svg[^>]*class="[^"]*self-center[^"]*text-emerald-pearl-readable[^"]*"[^>]*aria-hidden="true"/)
    expect(html.indexOf('</div><svg')).toBeGreaterThan(html.indexOf('Beginner Adults'))
  })

  it('a row with no safe target has no link and no chevron, and the avatar initials sit on a Pearl tile', () => {
    const html = renderToStaticMarkup(createElement(SessionRows, { cards: [card({ target: { kind: 'session', id: '../admin' } })] }))
    expect(html).not.toContain('href=')
    expect(html).not.toContain('<svg')
    expect(html).toContain('bg-emerald-pearl-pearl-white text-emerald-pearl-readable')
    expect(html).not.toContain('bg-gray-100')
  })

  it('the day, time and price option rows are r6 bordered rows with a radio mark and Emerald selection, and no clay colour', () => {
    const parts = readFileSync('src/components/find/find-parts.tsx', 'utf8')
    const pick = parts.slice(parts.indexOf('export function PickChip('), parts.indexOf('const rowClass'))
    expect(pick).not.toMatch(/clay-|border-b|text-foreground/)
    expect(parts).toContain("o.selected ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-pearl-white font-semibold' : 'border-emerald-pearl-jade-mint'")
    expect(parts).toContain("o.selected ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-secondary-text-on-white'")
    expect(parts).toContain('aria-pressed={o.selected}')
    expect(parts).toContain('autoFocus={o.selected}')
  })
})

describe('Find Sessions comes back from a detail with the same query and filters', () => {
  const screen = (boundary: string) => renderToStaticMarkup(createElement(FindScreen, { signedIn: false, boundary }))

  it('renders the held query, What chip, day, time and price on the first paint of the same boundary, and nothing held for another', () => {
    holdFind('same', { side: 'sessions', sf: { ...EMPTY_SESSION_FILTERS, q: 'fremont', what: 'camp', day: 6, time: 'evening', max: 60 }, pf: EMPTY_PLAYER_FILTERS, scrollY: 380 })
    const back = screen('same')
    expect(back).toMatch(/<input[^>]*value="fremont"/)
    expect(back).toMatch(/aria-pressed="true"[^>]*>Camps</)
    for (const label of ['Sat', 'Evening', 'Up to \\$60']) expect(back).toMatch(new RegExp(`aria-haspopup="dialog"[^>]*bg-emerald-pearl-pure-white text-emerald-pearl-emerald-green">${label}<`))
    expect(back).not.toContain('>Any day<')
    expect(back).not.toContain('>Any time<')
    expect(back).not.toContain('>Any price<')
    clearFind()
    holdFind('same', { side: 'sessions', sf: { ...EMPTY_SESSION_FILTERS, q: 'fremont' }, pf: EMPTY_PLAYER_FILTERS, scrollY: 0 })
    const other = screen('other')
    expect(other).not.toContain('value="fremont"')
    // CTO: fresh entry starts collapsed — no filter rows until Filters opens.
    expect(other).toContain('aria-expanded="false"')
    expect(other).toContain('>Filters<')
    expect(other).not.toContain('>Any day<')
  })
})
