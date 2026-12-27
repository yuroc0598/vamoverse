import { describe, expect, it } from 'vitest'
import { createFindSession, SEARCH_DELAY, type FamilyRows, type FindApi, type PlayersData, type Scheduler, type SessionsData } from '@/lib/find-session'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function clock() {
  const queue: { at: number; run: () => void; live: boolean }[] = []
  let now = 0
  const schedule: Scheduler = (run, ms) => {
    const item = { at: now + ms, run, live: true }
    queue.push(item)
    return () => { item.live = false }
  }
  return { schedule, advance(ms: number) { now += ms; for (const item of queue) if (item.live && item.at <= now) { item.live = false; item.run() } }, pending: () => queue.filter((i) => i.live).length }
}

const sessionsOf = (...titles: string[]) => ({ level: null, yourCoaches: [], people: [], sessions: titles.map((title) => ({ title, target: { kind: 'session', id: title } })) }) as unknown as SessionsData
const playersOf = (...names: string[]) => ({ phone: null, results: names.map((name) => ({ name, userId: name, slug: null, kids: [] })) }) as unknown as PlayersData
const family = (...kids: string[]) => ([{ id: 'ply_self', displayName: 'Self Adult', guardianUserId: null, ratings: [], tier: null, photoUrl: null }, ...kids.map((k) => ({ id: `ply_${k.toLowerCase()}`, displayName: `${k} Kim`, guardianUserId: 'usr_dad', ratings: [], tier: null, photoUrl: null }))]) as unknown as FamilyRows

function harness(signedIn: boolean) {
  const calls = { family: [] as ReturnType<typeof deferred<FamilyRows>>[], find: [] as { input: unknown; d: ReturnType<typeof deferred<SessionsData>> }[], players: [] as { input: unknown; d: ReturnType<typeof deferred<PlayersData>> }[] }
  const api: FindApi = {
    familyList: () => { const d = deferred<FamilyRows>(); calls.family.push(d); return d.promise },
    findSearch: (input) => { const d = deferred<SessionsData>(); calls.find.push({ input, d }); return d.promise },
    playersSearch: (input) => { const d = deferred<PlayersData>(); calls.players.push({ input, d }); return d.promise },
  }
  const time = clock()
  const session = createFindSession({ signedIn, api, schedule: time.schedule })
  const seen: unknown[] = []
  session.subscribe(() => seen.push(session.getState()))
  return { calls, time, session, seen }
}

describe('a guest session', () => {
  it('searches at once with no player, shows nothing before the answer, and cannot open Players', async () => {
    const h = harness(false)
    h.session.start()
    h.time.advance(0)
    expect(h.calls.find).toHaveLength(1)
    expect(h.calls.find[0].input).toEqual({ matchLevel: false })
    expect(h.session.getState().sessions).toEqual({ status: 'loading', data: null })
    h.calls.find[0].d.resolve(sessionsOf('Clinic'))
    await flush()
    expect(h.session.getState().sessions.status).toBe('ready')
    h.session.setSide('players')
    expect(h.session.getState().side).toBe('sessions')
    expect(h.calls.players).toHaveLength(0)
  })
})

describe('a signed-in session', () => {
  it('waits for the family before the first search, then searches for the right viewer', async () => {
    const h = harness(true)
    h.session.start()
    h.time.advance(1000)
    expect(h.calls.find).toHaveLength(0)
    expect(h.session.getState().family).toBe('loading')
    h.calls.family[0].resolve(family('Noah', 'Leo'))
    await flush()
    h.time.advance(0)
    expect(h.session.getState().children.map((c) => c.name)).toEqual(['Noah', 'Leo'])
    expect(h.calls.find).toHaveLength(1)
    expect(h.calls.find[0].input).toEqual({ matchLevel: false, forPlayerId: 'none' })
  })

  it('a child pick sends that child and keeps All levels until My level is picked', async () => {
    const h = harness(true)
    h.session.start()
    h.calls.family[0].resolve(family('Noah'))
    await flush()
    h.time.advance(0)
    h.session.patchSessions({ childId: 'ply_noah' })
    h.time.advance(0)
    expect(h.calls.find.at(-1)!.input).toEqual({ matchLevel: false, forPlayerId: 'ply_noah' })
  })

  it('a Me pick omits forPlayerId for the guardian’s own fit and keeps All levels', async () => {
    const h = harness(true)
    h.session.start()
    h.calls.family[0].resolve(family('Noah'))
    await flush()
    h.time.advance(0)
    h.session.patchSessions({ meOnly: true, childId: null })
    h.time.advance(0)
    expect(h.calls.find.at(-1)!.input).toEqual({ matchLevel: false })
  })

  it('typing waits for a pause, collapses to one request with the latest text, and Enter does not wait', async () => {
    const h = harness(false)
    h.session.start()
    h.time.advance(0)
    h.calls.find[0].d.resolve(sessionsOf('A'))
    await flush()
    h.session.patchSessions({ q: 'fre' })
    h.session.patchSessions({ q: 'fremont' })
    h.time.advance(SEARCH_DELAY - 1)
    expect(h.calls.find).toHaveLength(1)
    h.time.advance(1)
    expect(h.calls.find).toHaveLength(2)
    expect(h.calls.find[1].input).toEqual({ matchLevel: false, q: 'fremont' })
    h.session.patchSessions({ q: 'fremont ' })
    h.session.patchSessions({ q: 'fremont c' })
    h.session.submit()
    h.time.advance(0)
    expect(h.calls.find).toHaveLength(3)
    expect(h.calls.find[2].input).toEqual({ matchLevel: false, q: 'fremont c' })
  })

  it('a late answer to an older request never replaces a newer one', async () => {
    const h = harness(false)
    h.session.start()
    h.time.advance(0)
    h.session.patchSessions({ what: 'camp' })
    h.time.advance(0)
    expect(h.calls.find).toHaveLength(2)
    h.calls.find[1].d.resolve(sessionsOf('Camp only'))
    await flush()
    h.calls.find[0].d.resolve(sessionsOf('Everything'))
    await flush()
    const s = h.session.getState().sessions
    expect(s.status === 'ready' && s.data.sessions.map((c) => c.title)).toEqual(['Camp only'])
  })

  it('a failed search says so and Try again runs it once more', async () => {
    const h = harness(false)
    h.session.start()
    h.time.advance(0)
    h.calls.find[0].d.reject(new Error('down'))
    await flush()
    expect(h.session.getState().sessions).toEqual({ status: 'failed' })
    h.session.retry()
    h.time.advance(0)
    expect(h.calls.find).toHaveLength(2)
    expect(h.session.getState().sessions).toEqual({ status: 'loading', data: null })
  })

  it('a family change that drops the picked child clears the pick and searches again without that child', async () => {
    const h = harness(true)
    h.session.start()
    h.calls.family[0].resolve(family('Noah', 'Leo'))
    await flush()
    h.time.advance(0)
    h.session.patchSessions({ childId: 'ply_noah', anyLevel: false })
    h.time.advance(0)
    h.calls.find.at(-1)!.d.resolve(sessionsOf('For Noah'))
    await flush()
    h.session.refreshFamily()
    h.calls.family[1].resolve(family('Leo'))
    await flush()
    h.time.advance(0)
    expect(h.session.getState().sf).toMatchObject({ childId: null, anyLevel: true })
    expect(h.calls.find.at(-1)!.input).toEqual({ matchLevel: false, forPlayerId: 'none' })
  })

  it('Players need a signed-in viewer, send the near radius by default and a filter instead of it once one is set', async () => {
    const h = harness(true)
    h.session.start()
    h.calls.family[0].resolve(family())
    await flush()
    h.session.setSide('players')
    h.time.advance(0)
    expect(h.calls.players[0].input).toEqual({ query: '', adultOnly: true, nearMiles: 20 })
    h.session.patchPlayers({ role: 'coach' })
    h.time.advance(0)
    expect(h.calls.players[1].input).toEqual({ query: '', adultOnly: true, role: 'coach' })
  })
})

describe('a session that comes back from a profile', () => {
  type Restore = NonNullable<Parameters<typeof createFindSession>[0]['restore']>
  const restore: Restore = {
    side: 'sessions',
    sf: { q: 'fremont', what: 'camp', dateFrom: '2026-12-16', dateTo: '2026-12-16', time: null, max: null, anyLevel: false, audience: null, childId: 'ply_noah', meOnly: false },
    pf: { q: '@sam', role: 'hitter', level: null, area: null },
  }
  const build = (signedIn: boolean, r: Restore | null) => {
    const calls = { family: [] as ReturnType<typeof deferred<FamilyRows>>[], find: [] as { input: unknown; d: ReturnType<typeof deferred<SessionsData>> }[], players: [] as { input: unknown; d: ReturnType<typeof deferred<PlayersData>> }[] }
    const api: FindApi = {
      familyList: () => { const d = deferred<FamilyRows>(); calls.family.push(d); return d.promise },
      findSearch: (input) => { const d = deferred<SessionsData>(); calls.find.push({ input, d }); return d.promise },
      playersSearch: (input) => { const d = deferred<PlayersData>(); calls.players.push({ input, d }); return d.promise },
    }
    const time = clock()
    return { calls, time, session: createFindSession({ signedIn, api, schedule: time.schedule, restore: r }) }
  }

  it('starts with the same query and filters and searches at once, without waiting out the typing pause', () => {
    const h = build(false, { ...restore, sf: { ...restore.sf, childId: null } })
    expect(h.session.getState().sf).toMatchObject({ q: 'fremont', what: 'camp', dateFrom: '2026-12-16' })
    h.session.start()
    h.time.advance(0)
    expect(h.calls.find).toHaveLength(1)
    expect(h.calls.find[0].input).toEqual({ matchLevel: false, what: ['camp'], q: 'fremont', dateFrom: '2026-12-16', dateTo: '2026-12-16' })
  })

  it('a guardian’s child is kept when the family still has them and dropped when it does not', async () => {
    const kept = build(true, restore)
    kept.session.start()
    kept.calls.family[0].resolve(family('Noah'))
    await flush()
    kept.time.advance(0)
    expect(kept.session.getState().sf.childId).toBe('ply_noah')
    expect(kept.calls.find.at(-1)!.input).toMatchObject({ forPlayerId: 'ply_noah' })

    const gone = build(true, restore)
    gone.session.start()
    gone.calls.family[0].resolve(family('Ava'))
    await flush()
    gone.time.advance(0)
    expect(gone.session.getState().sf.childId).toBeNull()
    expect(gone.calls.find.at(-1)!.input).toMatchObject({ forPlayerId: 'none' })
  })

  it('a guardian who chose Noah, Any level and Camps gets that exact search back after the real event page', async () => {
    const dave: Restore = { ...restore, sf: { ...restore.sf, q: '', dateFrom: null, dateTo: null, what: 'camp', anyLevel: true, childId: 'ply_noah' } }
    const h = build(true, dave)
    h.session.start()
    h.calls.family[0].resolve(family('Noah', 'Leo'))
    await flush()
    h.time.advance(0)
    expect(h.session.getState().sf).toMatchObject({ what: 'camp', anyLevel: true, childId: 'ply_noah' })
    expect(h.calls.find).toHaveLength(1)
    expect(h.calls.find[0].input).toEqual({ matchLevel: false, what: ['camp'], forPlayerId: 'ply_noah' })
  })

  it('comes back on Players with the same name and role and searches them at once', async () => {
    const h = build(true, { ...restore, side: 'players' })
    h.session.start()
    h.calls.family[0].resolve(family())
    await flush()
    h.time.advance(0)
    expect(h.session.getState().side).toBe('players')
    expect(h.calls.players[0].input).toEqual({ query: '@sam', adultOnly: true, role: 'hitter' })
    expect(h.calls.find).toHaveLength(0)
  })

  it('shows loading, never the previous viewer’s results, until its own answer', () => {
    const h = build(false, restore)
    expect(h.session.getState().sessions).toEqual({ status: 'loading', data: null })
    expect(h.session.getState().players).toEqual({ status: 'loading', data: null })
  })
})

describe('a session boundary: nothing crosses from one viewer to the next', () => {
  it('signed-in A to signed-in B: A’s late answers, family and pick never reach B', async () => {
    const a = harness(true)
    a.session.start()
    a.calls.family[0].resolve(family('Noah'))
    await flush()
    a.time.advance(0)
    a.session.patchSessions({ childId: 'ply_noah' })
    a.time.advance(0)
    const aSearch = a.calls.find.at(-1)!
    a.session.refreshFamily()
    const aFamilyLate = a.calls.family[1]
    const aSeen = a.seen.length

    a.session.dispose()

    const b = harness(true)
    b.session.start()
    expect(b.session.getState().children).toEqual([])
    expect(b.session.getState().sf.childId).toBeNull()
    expect(b.session.getState().sessions).toEqual({ status: 'loading', data: null })
    b.calls.family[0].resolve(family('Ava'))
    await flush()
    b.time.advance(0)
    expect(b.calls.find.at(-1)!.input).toEqual({ matchLevel: false, forPlayerId: 'none' })

    aSearch.d.resolve(sessionsOf('A private result'))
    aFamilyLate.resolve(family('Noah', 'Leo'))
    await flush()
    b.time.advance(SEARCH_DELAY)
    expect(JSON.stringify(b.session.getState())).not.toMatch(/A private result|Noah|ply_noah|Leo/)
    expect(b.session.getState().children.map((c) => c.name)).toEqual(['Ava'])
    expect(a.seen).toHaveLength(aSeen)
    expect(JSON.stringify(a.session.getState().sessions)).not.toContain('A private result')
    b.calls.find.at(-1)!.d.resolve(sessionsOf('B result'))
    await flush()
    expect(JSON.stringify(b.session.getState().sessions)).toContain('B result')
  })

  it('signed-in to guest: the guest starts empty, and the old viewer’s search, Players and family answers all land nowhere', async () => {
    const a = harness(true)
    a.session.start()
    a.calls.family[0].resolve(family('Noah'))
    await flush()
    a.time.advance(0)
    a.session.setSide('players')
    a.time.advance(0)
    const aPlayers = a.calls.players.at(-1)!
    a.session.setSide('sessions')
    a.time.advance(0)
    const aFind = a.calls.find.at(-1)!
    a.session.dispose()

    const guest = harness(false)
    guest.session.start()
    guest.time.advance(0)
    const state = guest.session.getState()
    expect(state).toMatchObject({ side: 'sessions', family: 'ready', children: [] })
    expect(state.sessions).toEqual({ status: 'loading', data: null })
    expect(state.players).toEqual({ status: 'loading', data: null })
    aPlayers.d.resolve(playersOf('Someone private'))
    aFind.d.resolve(sessionsOf('A private result'))
    await flush()
    expect(JSON.stringify(guest.session.getState())).not.toMatch(/Someone private|A private result/)
    expect(JSON.stringify(a.session.getState())).not.toMatch(/Someone private|A private result/)
    expect(guest.calls.find.at(-1)!.input).toEqual({ matchLevel: false })
  })

  it('a disposed session ignores every call, cancels its timers and never publishes', async () => {
    const h = harness(true)
    h.session.start()
    h.calls.family[0].resolve(family('Noah'))
    await flush()
    h.time.advance(0)
    expect(h.calls.find).toHaveLength(1)
    h.session.patchSessions({ q: 'x' })
    expect(h.time.pending()).toBeGreaterThan(0)
    h.session.dispose()
    expect(h.time.pending()).toBe(0)
    const before = JSON.stringify(h.session.getState())
    h.session.patchSessions({ q: 'y' })
    h.session.setSide('players')
    h.session.submit()
    h.session.retry()
    h.session.refreshFamily()
    h.time.advance(5000)
    await flush()
    expect(JSON.stringify(h.session.getState())).toBe(before)
    expect(h.calls.family).toHaveLength(1)
    expect(h.calls.find).toHaveLength(1)
  })
})
