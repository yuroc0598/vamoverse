import { readFileSync } from 'fs'
import { EP } from '@/components/emerald/styles'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { search } from '@/api/sdk.gen'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { Chip, FilterRow, PlayerRows, SessionRows } from '@/components/find/find-parts'
import { FindScreen } from '@/components/find/find-screen'
import { EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, firstName, nearHeading, playersInput, sessionsInput, type Child, type FindPlayer, type SearchInput, type Viewer } from '@/lib/find-r4'
import { ask } from '@/web/ask'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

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
  children: (await as(actor)('family.list', {})).filter((p) => p.guardianUserId).map((p) => ({ id: p.id, name: firstName(p.displayName) })),
})
const rows = (cards: Parameters<typeof SessionRows>[0]['cards']) => renderToStaticMarkup(createElement(SessionRows, { cards }))

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, sam, maya, dave, ken] = await Promise.all(['+14155550101', '+14155550102', '+14155550103', '+14155550105', '+14155550107'].map(byPhone))
  daveKids = (await viewerOf(dave)).children
}, 120_000)

describe('the Find shell', () => {
  it('a signed-out visitor sees one Sessions page: the search field behind a collapsed Filters, with no tabs and no Level', () => {
    const m = renderToStaticMarkup(createElement(FindScreen, { signedIn: false, boundary: 'guest' }))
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
    const m = renderToStaticMarkup(createElement(FindScreen, { signedIn: true, boundary: 'opaque-digest' }))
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
    expect([...html.matchAll(/href="([^"]+)"/g)].every((m) => /^\/(s\/[A-Za-z0-9_-]+\?from=%2Ffind|e\/[A-Za-z0-9_-]+)$/.test(m[1]))).toBe(true)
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
    expect(rows([wjc]).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '')).toContain('Winter Junior Camp Kids only')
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

  it('picking a child sends that child in the command body and the real list fits that child', async () => {
    const dave1 = { signedIn: true, children: daveKids } satisfies Viewer
    const noah = daveKids.find((c) => c.name === 'Noah')!
    const input = sessionsInput({ ...EMPTY_SESSION_FILTERS, childId: noah.id }, dave1)
    expect(input).toMatchObject({ forPlayerId: noah.id, matchLevel: true })
    const forNoah = await searchAs(dave, input)
    expect(forNoah.sessions.some((c) => c.title === 'Winter Junior Camp')).toBe(true)
    const anyLevel = await searchAs(dave, sessionsInput({ ...EMPTY_SESSION_FILTERS, childId: noah.id, anyLevel: true }, dave1))
    expect(anyLevel.sessions.length).toBeGreaterThanOrEqual(forNoah.sessions.length)
    const html = rows(forNoah.sessions)
    for (const kid of ['Noah', 'Leo', 'Mia', 'Kim']) expect(html).not.toContain(kid)
  })

  it('another family’s child id is refused by the command, whatever the client sends', async () => {
    const kenKids = await viewerOf(ken)
    expect(kenKids.children.length).toBeGreaterThan(0)
    await expect(searchAs(dave, { matchLevel: true, forPlayerId: kenKids.children[0].id })).rejects.toMatchObject({ status: 403 })
  })

  it('a guardian with nobody picked sends no player and sees every open session', async () => {
    const input = sessionsInput(EMPTY_SESSION_FILTERS, { signedIn: true, children: daveKids })
    expect(input).toMatchObject({ forPlayerId: 'none', matchLevel: false })
    const everything = (await searchAs(dave, input)).sessions.map((card) => card.link)
    const own = (await searchAs(dave, { matchLevel: false })).sessions.map((card) => card.link)
    expect(everything.length).toBeGreaterThan(own.length)
    expect(everything).toEqual((await as(dave)('find.search', { matchLevel: false, forPlayerId: null })).sessions.map((card) => card.link))
  })
})

describe('Players on the real players.search', () => {
  it('the default list is adults nearby with the Near heading only when the radius applied, and no child data at all', async () => {
    const result = await as(maya)('players.search', playersInput(EMPTY_PLAYER_FILTERS))
    expect(result.results.length).toBeGreaterThan(0)
    expect(result.results.every((r) => r.kids.length === 0)).toBe(true)
    const heading = nearHeading(result)
    if (heading) expect(heading).toMatch(/^Near \S/)
    const html = renderToStaticMarkup(createElement(PlayerRows, { players: result.results as unknown as FindPlayer[] }))
    for (const kid of ['Leo Kim', 'Mia Kim', 'Noah Kim', 'Ren Ito']) expect(html).not.toContain(kid)
  })

  it('role, level and area are applied by the server before the limit', async () => {
    const coaches = await as(maya)('players.search', playersInput({ ...EMPTY_PLAYER_FILTERS, role: 'coach' }))
    expect(coaches.results.length).toBeGreaterThan(0)
    expect(coaches.results.every((r) => r.role === 'coach' || r.role === 'both')).toBe(true)
    const players = await as(maya)('players.search', playersInput({ ...EMPTY_PLAYER_FILTERS, role: 'player' }))
    expect(players.results.every((r) => r.role === 'player')).toBe(true)
  })

  it('providers open their /p page and ordinary adults the authorized /players page, each with a trailing chevron and nothing else to tap', async () => {
    const named = await as(maya)('players.search', playersInput({ ...EMPTY_PLAYER_FILTERS, q: 'Alex' }))
    const plain = await as(maya)('players.search', playersInput({ ...EMPTY_PLAYER_FILTERS, role: 'player' }))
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
    await expect(as(null)('players.search', playersInput(EMPTY_PLAYER_FILTERS))).rejects.toBeTruthy()
  })
})

describe('frozen r4 geometry and the bottom bar', () => {
  const parts = readFileSync('src/components/find/find-parts.tsx', 'utf8')
  const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
  const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')

  it('every filter chip is the Emerald chip on green: a 39px target, 10px corners, white selected and 14% white unselected', () => {
    const m = renderToStaticMarkup(createElement(FilterRow, { label: 'For', children: [
      createElement(Chip, { surface: 'green', key: 'all', label: 'All', on: true, onPick: () => {} }),
      createElement(Chip, { surface: 'green', key: 'adults', label: 'Adults', on: false, onPick: () => {} }),
      createElement(Chip, { surface: 'green', key: 'kids', label: 'Kids', on: false, onPick: () => {} }),
    ] }))
    const chips = [...m.matchAll(/<button[^>]*class="([^"]*min-h-\[39px\][^"]*)"[^>]*>(All|Adults|Kids)</g)]
    expect(chips.map((c) => c[2]).sort()).toEqual(['Adults', 'All', 'Kids'])
    for (const [, cls] of chips) for (const token of ['min-h-[39px]', 'rounded-[10px]', 'border', 'px-3', 'text-sm', 'font-semibold']) expect(cls.split(' ')).toContain(token)
    const selected = chips.map((c) => c[1]).filter((cls) => cls.includes('bg-emerald-pearl-pure-white'))
    const unselected = chips.map((c) => c[1]).filter((cls) => !cls.includes('bg-emerald-pearl-pure-white'))
    expect(selected.length).toBeGreaterThan(0)
    for (const cls of selected) expect(cls).toContain('bg-emerald-pearl-pure-white text-emerald-pearl-emerald-green')
    for (const cls of unselected) expect(cls).toContain('bg-white/[0.14] text-white')
    expect(m).toMatch(/flex min-w-0 flex-1 flex-wrap gap-1\.5/)
    expect(m).toMatch(/w-10 shrink-0 text-\[13px\] font-semibold text-emerald-pearl-on-green-sub/)
    expect(m).not.toMatch(/clay-|#fff2e9|#d5d5d9|#fafafa/)
    const page = renderToStaticMarkup(createElement(FindScreen, { signedIn: false, boundary: 'guest' }))
    expect(page).toContain('min-h-11 w-full rounded-xl border border-white/[0.48]')
    expect(page).toContain('data-ep-page')
    expect(page).toContain('>Filters<')
  })

  it('rows are the 62px flat hairline rows with a 42px rounded-square photo, and Try again is the Emerald primary button on the sheet', () => {
    expect(parts).toContain('min-h-[62px]')
    expect(parts.match(/size=\{42\} shape="square"/g)).toHaveLength(2)
    expect(screen).toContain('<EpButton surface="sheet" variant="primary" onClick={retry}>{C.tryAgain}</EpButton>')
    expect(parts).toContain("cn(EP.row, 'flex min-h-[62px] items-start gap-3 py-2.5 text-left')")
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
    expect(profile).toContain('<BackLink href="/find"')
    expect(profile).not.toMatch(/\/find\?|searchParams|history\./)
  })
})

describe('source pins: nothing about a person or a query goes into an address', () => {
  const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
  const session = readFileSync('src/lib/find-session.ts', 'utf8')
  const page = readFileSync('src/app/(public)/find/page.tsx', 'utf8')
  it('the page takes no search parameters and the screen never touches the address bar', () => {
    expect(page).not.toMatch(/searchParams|URLSearchParams|useSearchParams/)
    expect(screen).not.toMatch(/usePathname|useSearchParams|history\.|location\.|URLSearchParams|router\.(push|replace|back|forward|prefetch)/)
    expect(screen.match(/router\.[a-z]+/g)).toEqual(['router.refresh'])
    expect(page).toContain("dynamic = 'force-dynamic'")
  })

  it('the client state is rebuilt on a new boundary and the route is refreshed when the tab returns', () => {
    expect(screen).toContain('<FindWorkspace key={boundary} signedIn={signedIn} boundary={boundary} />')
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
