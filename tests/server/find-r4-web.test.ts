import { readFileSync } from 'fs'
import { EP } from '@/components/emerald/styles'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { search } from '@/api/sdk.gen'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { Chip, FilterRow, PlayerRows, SessionRows } from '@/components/find/find-parts'
import { FindScreen } from '@/components/find/find-screen'
import { childLevel, EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, firstName, nearHeading, playersInput, sessionsInput, type Child, type FindPlayer, type SearchInput, type Viewer } from '@/lib/find-r4'
import { ask } from '@/web/ask'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { FIND_STARTS, findStartOf } from '@/lib/find-start'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

let alex: Actor, sam: Actor, maya: Actor, dave: Actor, ken: Actor
let daveKids: readonly Child[]

const searchAs = async (actor: Actor | null, query: SearchInput) => {
  const session = actor && (await createSession(db, actor.userId, 'web'))
  request.headers = new Headers({ host: 'localhost:3000', ...(session ? { cookie: `${webCookieName()}=${session.token}` } : {}) })
  return ask(search, { query })
}
const sessionsFor = (actor: Actor | null, viewer: Viewer, patch: Partial<typeof EMPTY_SESSION_FILTERS> = {}) => searchAs(actor, sessionsInput({ ...EMPTY_SESSION_FILTERS, ...patch }, viewer))
const viewerOf = async (actor: Actor): Promise<Viewer> => ({
  signedIn: true,
  children: (await as(actor)('family.list', {})).filter((p) => p.guardianUserId).map((p) => ({ id: p.id, name: firstName(p.displayName), level: childLevel(p), photoUrl: p.photoUrl })),
})
const rows = (cards: Parameters<typeof SessionRows>[0]['cards'], kids: readonly string[] = []) => renderToStaticMarkup(createElement(SessionRows, { cards, childIds: kids }))

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, sam, maya, dave, ken] = await Promise.all(['+14155550101', '+14155550102', '+14155550103', '+14155550105', '+14155550107'].map(byPhone))
  daveKids = (await viewerOf(dave)).children
}, 120_000)

describe('the Find shell', () => {
  it('a signed-out visitor sees one Sessions page: the search field behind a collapsed Filters, with no tabs and no Level', () => {
    const m = renderToStaticMarkup(createElement(FindScreen, { signedIn: false, boundary: 'guest', today: '2026-12-01' }))
    expect(m).toContain('>Find<')
    expect(m).toContain('placeholder="Coach, club or area"')
    expect(m).toContain('role="search"')
    expect(m).toContain('>Filters<')
    expect(m).toContain('aria-expanded="false"')
    expect(m).not.toContain('>Any day<')
    expect(m).not.toContain('role="tablist"')
    expect(m).not.toContain('Players')
    expect(m).not.toContain('My level')
    expect(m).not.toContain('Search</button>')
    expect(m).toContain('Searching…')
  })

  it('a signed-in visitor gets the compact Sessions | Players tabs beside the title, and the For and Level rows wait until the family is known', () => {
    const m = renderToStaticMarkup(createElement(FindScreen, { signedIn: true, boundary: 'opaque-digest', today: '2026-12-01' }))
    expect(m).toContain('role="tablist"')
    expect(m).toMatch(/role="tab"[^>]*aria-selected="true"[\s\S]*?Sessions</)
    expect(m).toMatch(/role="tab"[^>]*aria-selected="false"[\s\S]*?Players</)
    expect(m).toContain('role="tabpanel"')
    expect(m).not.toContain('>Adults<')
    expect(m).not.toContain('My level')
    expect(m).toContain('>Filters<')
  })
})

describe('Sessions on the real find.search', () => {
  it('a visitor sees real typed cards with the existing /s and /e targets and the exact Winter Junior Camp', async () => {
    const result = await sessionsFor(null, { signedIn: false, children: [] })
    const html = rows(result.sessions)
    expect(result.sessions.length).toBeGreaterThan(3)
    for (const c of result.sessions) {
      expect(c.typeText.length).toBeGreaterThan(0)
      expect(html).toContain(c.typeText)
    }
    expect([...html.matchAll(/href="([^"]+)"/g)].every((m) => /^\/(s\/[A-Za-z0-9_-]+(\?date=\d{4}-\d{2}-\d{2}&amp;from=%2Ffind|\?from=%2Ffind)|e\/[A-Za-z0-9_-]+|p\/[A-Za-z0-9_-]+\/book\?date=\d{4}-\d{2}-\d{2}&amp;startsAt=[^"#]+)$/.test(m[1]))).toBe(true)
    expect(html).toContain('Winter Junior Camp')
    expect(html).toMatch(/Camp · 3 days/)
    expect(html).toMatch(/Kids only/)
    expect(html).not.toContain('<img')
  })

  it('the camp card shows its real facts and links to /e', async () => {
    const result = await sessionsFor(null, { signedIn: false, children: [] }, { what: 'camp' })
    expect(new Set(result.sessions.map((c) => c.kind))).toEqual(new Set(['camp']))
    const wjc = result.sessions.find((c) => c.title === 'Winter Junior Camp')!
    expect(wjc).toMatchObject({ typeText: 'Camp · 3 days', kidsOnly: true, priceText: 'from $225', target: { kind: 'event', id: expect.any(String) } })
    expect(rows([wjc])).toContain(`href="/e/${wjc.target.id}"`)
    const words = rows([wjc]).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '')
    expect(words).toContain('Winter Junior Camp')
    expect(words).toContain('Kids only')
  })

  it('What narrows to private, paid hitting and group, and each card matches its type', async () => {
    const v: Viewer = { signedIn: false, children: [] }
    const priv = (await sessionsFor(null, v, { what: 'private' })).sessions
    const hit = (await sessionsFor(null, v, { what: 'hitting' })).sessions
    const grp = (await sessionsFor(null, v, { what: 'group' })).sessions
    expect(priv.every((c) => c.typeText === 'Private lesson · 1 player')).toBe(true)
    expect(hit.every((c) => c.typeText === 'Paid hitting · 1 player')).toBe(true)
    expect(grp.length).toBeGreaterThan(0)
    expect(grp.every((c) => c.lessonKind === 'group' || c.lessonKind === 'semi_private')).toBe(true)
  })

  it('every private and paid hitting slot shows its own date, so two slots never read the same', async () => {
    const v: Viewer = { signedIn: false, children: [] }
    const slots = (await sessionsFor(null, v)).sessions.filter((c) => c.lessonKind === 'private' || c.lessonKind === 'hitting')
    expect(slots.length).toBeGreaterThan(2)
    const html = rows(slots)
    expect(html).not.toMatch(/Available · [A-Za-z]{3}\/[A-Za-z]{3}/)
    const lines = slots.map((c) => `${c.providerName}|${c.typeText}|${c.rangeText || c.whenText}`)
    expect(new Set(lines).size).toBe(lines.length)
    for (const c of slots) expect(c.rangeText || c.whenText).toMatch(/[A-Z][a-z]{2}, [A-Z][a-z]{2} \d/)
  })

  it('a paid hitter never finds themselves, and a coach never finds their own sessions', async () => {
    const asSam = (await sessionsFor(sam, await viewerOf(sam))).sessions
    expect(asSam.some((c) => c.providerName === 'Sam Okafor')).toBe(false)
    expect(rows(asSam)).not.toContain('Sam Okafor')
    const asAlex = (await sessionsFor(alex, await viewerOf(alex))).sessions
    expect(asAlex.some((c) => c.providerName === 'Alex Rivera')).toBe(false)
  })

  it('a price cap, a day and a time only ever shrink the list', async () => {
    const v: Viewer = { signedIn: false, children: [] }
    const all = (await sessionsFor(null, v)).sessions
    const capped = (await sessionsFor(null, v, { max: 30 })).sessions
    expect(capped.length).toBeLessThanOrEqual(all.length)
    expect(capped.every((c) => c.amountCents === null || c.amountCents <= 3000)).toBe(true)
    const evening = (await sessionsFor(null, v, { time: 'evening' })).sessions
    expect(evening.length).toBeLessThanOrEqual(all.length)
  })

  it('Adults and Kids filter by audience for a visitor', async () => {
    const v: Viewer = { signedIn: false, children: [] }
    const kids = (await sessionsFor(null, v, { audience: 'kids' })).sessions
    const adults = (await sessionsFor(null, v, { audience: 'adults' })).sessions
    expect(kids.some((c) => c.title === 'Winter Junior Camp')).toBe(true)
    expect(adults.some((c) => c.title === 'Winter Junior Camp')).toBe(false)
    expect(adults.every((c) => !c.kidsOnly)).toBe(true)
  })
})

describe('a guardian’s children', () => {
  it('the guardian’s chips come from family.list: first names of the managed children only', () => {
    expect(daveKids.map((c) => c.name).sort()).toEqual(['Leo', 'Mia', 'Noah'])
    expect(daveKids.every((c) => /^[A-Za-z0-9_-]+$/.test(c.id))).toBe(true)
  })

  it('picking a child sends that child in the command body and the real list fits that child; My level only ever shrinks it', async () => {
    const dave1 = { signedIn: true, children: daveKids } satisfies Viewer
    const noah = daveKids.find((c) => c.name === 'Noah')!
    const input = sessionsInput({ ...EMPTY_SESSION_FILTERS, childId: noah.id }, dave1)
    expect(input).toMatchObject({ forPlayerId: noah.id, matchLevel: false })
    const forNoah = await searchAs(dave, input)
    expect(forNoah.sessions.some((c) => c.title === 'Winter Junior Camp')).toBe(true)
    const myLevel = await searchAs(dave, sessionsInput({ ...EMPTY_SESSION_FILTERS, childId: noah.id, anyLevel: false }, dave1))
    expect(forNoah.sessions.length).toBeGreaterThanOrEqual(myLevel.sessions.length)
    const html = rows(forNoah.sessions, daveKids.map((c) => c.id))
    expect(html).not.toContain('Kim')
    expect(html).toContain('Leo and Mia are in')
  })

  it('another family’s child id is refused by the command, whatever the client sends', async () => {
    const kenKids = await viewerOf(ken)
    expect(kenKids.children.length).toBeGreaterThan(0)
    await expect(searchAs(dave, { matchLevel: true, forPlayerId: kenKids.children[0].id })).rejects.toMatchObject({ status: 403 })
  })

  it('a guardian with nobody picked sends no player and sees every open session, without lessons that are taken', async () => {
    const input = sessionsInput(EMPTY_SESSION_FILTERS, { signedIn: true, children: daveKids })
    expect(input).toMatchObject({ forPlayerId: 'none', matchLevel: false })
    const cards = (await searchAs(dave, input)).sessions
    const everything = cards.map((card) => card.link)
    const own = (await searchAs(dave, { matchLevel: false })).sessions.map((card) => card.link)
    expect(everything.length).toBeGreaterThan(own.length)
    const direct = (await as(dave)('find.search', { matchLevel: false, forPlayerId: null })).sessions
    const taken = direct.filter((c) => c.lessonKind === 'private' && c.booked).map((c) => c.link)
    expect(taken.length).toBeGreaterThan(0)
    expect(everything.filter((link) => taken.includes(link))).toEqual([])
    expect(everything.some((link) => link.startsWith('/p/alex-rivera/book?date='))).toBe(true)
    const shown = new Set(cards.map((card) => card.title))
    const missing = direct.filter((c) => c.lessonKind !== 'private' && !everything.includes(c.link))
    expect(missing.filter((c) => !shown.has(c.title)).map((c) => c.title)).toEqual([])
  })

  it('one card per class carries the class line, and a class with two dates appears once', async () => {
    const result = await sessionsFor(null, { signedIn: false, children: [] })
    const groups = result.sessions.filter((c) => c.lessonKind === 'group' || c.lessonKind === 'semi_private')
    expect(groups.length).toBeGreaterThan(0)
    for (const c of groups) expect(c.scheduleText).toBeTruthy()
    expect(result.sessions.filter((c) => c.title === '3.5 Doubles Clinic')).toHaveLength(1)
  })
})

const oldSearch = (filters: Parameters<typeof playersInput>[0]) => {
  const { level, ...rest } = playersInput(filters)
  return level === 'low' || level === 'high' ? { ...rest, level } : rest
}

describe('Players on the real players.search', () => {
  it('the default list is adults nearby with the Near heading only when the radius applied, and no child data at all', async () => {
    const result = await as(maya)('players.search', oldSearch(EMPTY_PLAYER_FILTERS))
    expect(result.results.length).toBeGreaterThan(0)
    expect(result.results.every((r) => r.kids.length === 0)).toBe(true)
    const heading = nearHeading(result)
    if (heading) expect(heading).toMatch(/^Near \S/)
    const html = renderToStaticMarkup(createElement(PlayerRows, { players: result.results as unknown as FindPlayer[] }))
    for (const kid of ['Leo Kim', 'Mia Kim', 'Noah Kim', 'Ren Ito']) expect(html).not.toContain(kid)
  })

  it('role, level and area are applied by the server before the limit', async () => {
    const coaches = await as(maya)('players.search', oldSearch({ ...EMPTY_PLAYER_FILTERS, role: 'coach' }))
    expect(coaches.results.length).toBeGreaterThan(0)
    expect(coaches.results.every((r) => r.role === 'coach' || r.role === 'both')).toBe(true)
    const players = await as(maya)('players.search', oldSearch({ ...EMPTY_PLAYER_FILTERS, role: 'player' }))
    expect(players.results.every((r) => r.role === 'player')).toBe(true)
  })

  it('providers open their /p page and ordinary adults the authorized /players page, each with a trailing chevron and nothing else to tap', async () => {
    const named = await as(maya)('players.search', oldSearch({ ...EMPTY_PLAYER_FILTERS, q: 'Alex' }))
    const plain = await as(maya)('players.search', oldSearch({ ...EMPTY_PLAYER_FILTERS, role: 'player' }))
    const alexRow = named.results.find((r) => r.name === 'Alex Rivera')!
    expect(alexRow.target).toMatchObject({ kind: 'provider', href: '/p/alex-rivera' })
    expect(plain.results.length).toBeGreaterThan(0)
    expect(plain.results.every((r) => r.target.kind === 'adult' && r.target.href === `/players/${r.userId}`)).toBe(true)
    const linked = renderToStaticMarkup(createElement(PlayerRows, { players: named.results as unknown as FindPlayer[] }))
    expect([...linked.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toContain('/p/alex-rivera?from=%2Ffind')
    const adults = renderToStaticMarkup(createElement(PlayerRows, { players: plain.results as unknown as FindPlayer[] }))
    expect([...adults.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(plain.results.map((r) => `/players/${r.userId}`).sort())
    expect(adults.match(/lucide-chevron-right/g)).toHaveLength(plain.results.length)
    expect(adults).not.toContain('<button')
    expect(adults).not.toContain('Add')
  })

  it('a row whose target does not check out is shown without a link or a chevron', () => {
    const bad = [{ name: 'Kid Name', userId: 'usr_1', username: 'kid', photoUrl: null, roleLabel: 'Player', ratingText: null, city: null, target: { kind: 'adult', slug: null, userId: 'usr_1', href: '/people/ply_9' } }] as never
    const html = renderToStaticMarkup(createElement(PlayerRows, { players: bad }))
    expect(html).not.toContain('href=')
    expect(html).not.toContain('lucide-chevron-right')
  })

  it('a signed-out caller cannot look adults up', async () => {
    await expect(as(null)('players.search', oldSearch(EMPTY_PLAYER_FILTERS))).rejects.toBeTruthy()
  })
})

describe('frozen r4 geometry and the bottom bar', () => {
  const parts = readFileSync('src/components/find/find-parts.tsx', 'utf8')
  const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
  const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')

  it('every filter chip is the shared mint chip: a 32px pill at 13px in a 44px tap area, #456E59 picked and white at 74% unpicked', () => {
    const m = renderToStaticMarkup(createElement(FilterRow, { label: 'For' } as { label: string; children: ReactNode },
      createElement(Chip, { key: 'all', label: 'All', on: true, onPick: () => {} }),
      createElement(Chip, { key: 'adults', label: 'Adults', on: false, onPick: () => {} }),
      createElement(Chip, { key: 'kids', label: 'Kids', on: false, onPick: () => {} }),
    ))
    const chips = [...m.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*><span class="([^"]*)"[^>]*>(All|Adults|Kids)</g)]
    expect(chips.map((c) => c[3]).sort()).toEqual(['Adults', 'All', 'Kids'])
    for (const [, , cls] of chips) for (const token of ['h-8', 'rounded-[18px]', 'text-[13px]', 'font-[570]']) expect(cls.split(' ')).toContain(token)
    expect(chips.find((c) => c[3] === 'All')?.[1]).toBe('true')
    expect(chips.find((c) => c[3] === 'All')?.[2]).toContain('bg-[#456E59] text-white')
    for (const c of chips.filter((c) => c[3] !== 'All')) expect(c[2]).toContain('bg-white/[0.74] text-[#254A38]')
    expect(m).toMatch(/flex min-w-0 flex-1 flex-wrap gap-1\.5/)
    expect(m).toMatch(/w-10 shrink-0 text-\[13px\] font-semibold text-\[#61686B\]/)
    expect(m).not.toMatch(/clay-|#fff2e9|#d5d5d9|#fafafa/)
    const page = renderToStaticMarkup(createElement(FindScreen, { signedIn: false, boundary: 'guest', today: '2026-12-01' }))
    expect(page).toContain('min-h-11 w-full rounded-xl border border-emerald-pearl-line bg-white')
    expect(page).toContain('data-ep-page')
    expect(page).toContain('>Filters<')
  })

  it('rows are 62px hairline rows divided on the list item: a 62px time column, a 32px round photo or kind icon, 13px words and the status on the right', () => {
    expect(parts).toContain('min-h-[62px]')
    expect(parts.match(/size=\{32\} shape="round"/g)).toHaveLength(2)
    expect(parts).toContain('w-[62px]')
    expect(parts).toContain('text-[13px] font-bold')
    expect(parts).toContain('text-[13px] font-[650]')
    expect(screen).toContain('<EpButton surface="sheet" variant="primary" onClick={retry}>{C.tryAgain}</EpButton>')
    expect(parts).toContain("const rowClass = 'flex min-h-[62px] items-start gap-3 py-2.5 text-left transition-colors hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white'")
    expect(parts).toContain("const rowDivider = cn('border-b last:border-b-0', EP.hairline)")
    expect(parts.match(/<li key=\{.+?\} className=\{rowDivider\}>/g)).toHaveLength(2)
    expect(screen).not.toMatch(/bg-clay-500 text-white|bg-black|bg-primary/)
  })

  it('on a phone the page keeps room above the bottom bar so the last row is never covered', () => {
    expect(shell).toContain('pb-[var(--shell-pad-bottom)]')
    expect(readFileSync('src/app/globals.css', 'utf8')).toContain('--shell-pad-bottom: calc(7rem + env(safe-area-inset-bottom));')
    expect(shell).toContain('<nav className={EP.nav.bar}')
    expect(EP.nav.bar).toMatch(/fixed inset-x-0 bottom-0 z-20[^']*md:hidden/)
    const layout = readFileSync('src/app/(public)/layout.tsx', 'utf8')
    expect(layout).toContain('<AppFrame actor={actor}>')
  })
})

describe('coming back from a profile', () => {
  const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
  const parts = readFileSync('src/components/find/find-parts.tsx', 'utf8')
  const profile = readFileSync('src/app/(app)/players/[userId]/page.tsx', 'utf8')

  it('a tap on a row holds this session’s query, filters and scroll, and the next Find for the same boundary restores them once', () => {
    expect(parts.match(/onClick=\{onLeave\}/g)).toHaveLength(2)
    expect(screen).toContain('const leave = () => holdFind(boundary, { side, sf, pf, scrollY: window.scrollY })')
    expect(screen).toContain('onLeave={leave}')
    expect(screen).toContain('useState<FindSnapshot | null>(() => restoreSnapshot(peekFind(boundary), { signedIn }))')
    expect(screen).toContain('clearFind()')
    expect(screen).toContain('window.scrollTo(0, restore.scrollY)')
    expect(screen).toContain('boundary={boundary}')
  })

  it('Back from a profile is the plain Find page with no query, name or child in the address', () => {
    expect(profile).toContain("href: '/find'")
    expect(profile).toContain('safeFrom')
    expect(profile).not.toMatch(/\/find\?|history\./)
  })
})

describe('source pins: nothing about a person or a query goes into an address', () => {
  const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
  const session = readFileSync('src/lib/find-session.ts', 'utf8')
  const page = readFileSync('src/app/(public)/find/page.tsx', 'utf8')
  it('the page only takes the fixed words of a Next steps row and the screen never touches the address bar', () => {
    expect(page.match(/searchParams\b/g)).toHaveLength(3)
    expect(page).toContain('start={findStartOf(await searchParams, signedIn)}')
    expect(page).not.toMatch(/URLSearchParams|useSearchParams/)
    expect(Object.values(FIND_STARTS)).toEqual(['/find?tab=players&role=coach', '/find?what=camp&for=child', '/find?what=group', '/find?tab=players&role=player', '/find?what=tournament'])
    expect(findStartOf({ q: 'Maya', for: 'ply_1', childId: 'ply_1' }, true)).toBeNull()
    expect(findStartOf({ what: 'camp', for: 'ply_1', q: 'Maya' }, true)).toMatchObject({ onlyChild: false, sf: { q: '', childId: null } })
    expect(screen).not.toMatch(/usePathname|useSearchParams|history\.|location\.|URLSearchParams|router\.(push|replace|back|forward|prefetch)/)
    expect(screen.match(/router\.[a-z]+/g)).toEqual(['router.refresh'])
    expect(page).toContain("dynamic = 'force-dynamic'")
  })

  it('the client state is rebuilt on a new boundary and the route is refreshed when the tab returns', () => {
    expect(screen).toContain('<FindWorkspace key={boundary} signedIn={signedIn} boundary={boundary} today={today} start={start} />')
    expect(screen).toContain("window.addEventListener('pageshow', onShow)")
    expect(screen).toContain("document.addEventListener('visibilitychange', onVisible)")
    expect(screen).toContain('next.dispose()')
    expect(page).toContain('findBoundaryOf(auth.authSessionKey)')
    expect(page).not.toMatch(/chatBoundaryOf|cookies\(|authSessionKey\}|token/)
  })

  it('results are fenced and the children come from family.list, never from the server component', () => {
    expect(screen).toContain('send(listPlayers, {})')
    expect(session).toContain('const live = () => !disposed && fences[side].current(token)')
    expect(session).toContain('const live = () => !disposed && fences.family.current(token)')
    expect(session.match(/if \(live\(\)\)/g)).toHaveLength(4)
    expect(session).toContain('if (!live()) return')
    expect(session).toContain('if (live() && state.family')
    expect(session).toContain('disposed = true')
    expect(page).not.toMatch(/family\.list|children/)
  })
})
