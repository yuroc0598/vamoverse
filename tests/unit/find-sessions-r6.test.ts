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
  kind: 'session', title: 'Beginner Adults', providerName: 'Alex Rivera', providerPhotoUrl: null, typeText: 'Group lesson · weekly · up to 6 players', lessonKind: 'group',
  occurrenceText: null, rangeText: 'Thursdays 6–7 PM', whenText: 'Thursdays', recurrence: null, levelText: 'UTR 3–4', spotsText: '1 spot left', priceText: '$40', availability: 'open',
  needsOk: null, kidsOnly: false, target: { kind: 'session', id: 'ses_abc123' }, ...over,
}) as unknown as FindCard

describe('Find Sessions rows and option sheets follow the approved look', () => {
  it('a linked session row has no chevron: time, kind icon, 13px words and the status on the right', () => {
    const html = renderToStaticMarkup(createElement(SessionRows, { cards: [card({})] }))
    expect(html).toContain('href="/s/ses_abc123?from=%2Ffind"')
    expect(html).not.toContain('lucide-chevron-right')
    expect(html).toContain('w-[62px]')
    expect(html).toContain('lucide-users')
    expect(html).toContain('Beginner Adults')
    expect(html).toContain('Thursdays 6–7 PM · UTR 3–4')
    expect(html).toContain('1 spot left')
  })

  it('a row with no safe target has no link, and a lesson without a photo shows initials on a Pearl tile', () => {
    const html = renderToStaticMarkup(createElement(SessionRows, { cards: [card({ target: { kind: 'session', id: '../admin' } })] }))
    expect(html).not.toContain('href=')
    expect(html).toContain('lucide-users')
    const lesson = renderToStaticMarkup(createElement(SessionRows, { cards: [card({ lessonKind: 'private', typeText: 'Private lesson · 1 player' })] }))
    expect(lesson).toContain('bg-emerald-pearl-pearl-white text-emerald-pearl-readable')
    expect(lesson).toContain('>AR<')
    expect(lesson).not.toContain('bg-gray-100')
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
  const screen = (boundary: string) => renderToStaticMarkup(createElement(FindScreen, { signedIn: false, boundary, today: '2026-12-01' }))

  it('renders the held query, the picked More entry, date, time and price on the first paint of the same boundary, and nothing held for another', () => {
    holdFind('same', { side: 'sessions', sf: { ...EMPTY_SESSION_FILTERS, q: 'fremont', what: 'camp', dateFrom: '2026-12-16', dateTo: '2026-12-16', time: 'evening', max: 60 }, pf: EMPTY_PLAYER_FILTERS, scrollY: 380 })
    const back = screen('same')
    expect(back).toMatch(/<input[^>]*value="fremont"/)
    expect(back).toMatch(/aria-haspopup="menu"[^>]*><span class="[^"]*bg-\[#456E59\][^"]*"/)
    for (const label of ['Dec 16', 'Evening', 'Up to \\$60']) expect(back).toMatch(new RegExp(`aria-haspopup="dialog"[^>]*><span class="[^"]*bg-\\[#456E59\\][^"]*">${label}<`))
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
