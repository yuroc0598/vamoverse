"use client"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { call } from '@/lib/client/api'
import {
  dayLabel, DAY_OPTIONS, FIND_R4_COPY as C, isGuardian, nearHeading, PLAYER_AREAS, PLAYER_LEVELS, PLAYER_ROLES,
  PRICE_OPTIONS, priceLabel, showsLevel, timeLabel, TIME_OPTIONS, WHAT_OPTIONS,
  type SessionFilters, type Viewer,
} from '@/lib/find-r4'
import { clearFind, holdFind, peekFind, restoreSnapshot, type FindSnapshot } from '@/lib/find-memory'
import { createFindSession, initialFindState, type FindApi, type FindSession, type Load, type SessionsData } from '@/lib/find-session'
import { Chip, FilterRow, FindTabs, PANEL_ID, PickChip, PlayerRows, SessionRows, tabLabelledBy } from './find-parts'

const browserApi: FindApi = {
  familyList: () => call('family.list', {}),
  findSearch: (input) => call('find.search', input),
  playersSearch: (input) => call('players.search', input),
}

const REFRESH_GAP = 1500

function SearchField({ id, label, value, onChange, onEnter }: { id: string; label: string; value: string; onChange: (value: string) => void; onEnter: () => void }) {
  return (
    <form role="search" autoComplete="off" onSubmit={(e) => { e.preventDefault(); onEnter() }}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <input id={id} type="search" value={value} placeholder={label} maxLength={80} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search"
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-full rounded-lg border border-[#d5d5d9] bg-[#fafafa] px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
    </form>
  )
}

function Results<T>({ load, empty, retry, rows, count }: { load: Load<T>; empty: string; retry: () => void; rows: (data: T) => ReactNode; count: (data: T) => number }) {
  const data = load.status === 'failed' ? null : load.data
  return (
    <div aria-live="polite" aria-busy={load.status === 'loading'}>
      {load.status === 'failed' && (
        <div role="alert" className="space-y-2 px-1 py-2">
          <p className="text-sm">{C.failed}</p>
          <button type="button" onClick={retry} className="min-h-11 rounded-lg border border-clay-500 bg-white px-4 text-sm font-semibold text-clay-500">{C.tryAgain}</button>
        </div>
      )}
      {load.status === 'loading' && !data && <p role="status" className="px-1 py-2 text-sm text-muted-foreground">{C.searching}</p>}
      {data && (count(data) === 0
        ? (load.status === 'ready' && <p className="px-1 py-2 text-sm text-muted-foreground">{empty}</p>)
        : rows(data))}
    </div>
  )
}


export function FindScreen({ signedIn, boundary }: { signedIn: boolean; boundary: string }) {
  const router = useRouter()
  const lastRefresh = useRef(0)
  useEffect(() => {
    const refresh = () => {
      const now = Date.now()
      if (now - lastRefresh.current < REFRESH_GAP) return
      lastRefresh.current = now
      router.refresh()
    }
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) refresh() }
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    window.addEventListener('pageshow', onShow)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [router])
  return <FindWorkspace key={boundary} signedIn={signedIn} boundary={boundary} />
}

const noopSubscribe = () => () => {}

function FindWorkspace({ signedIn, boundary }: { signedIn: boolean; boundary: string }) {
  const [restore] = useState<FindSnapshot | null>(() => restoreSnapshot(peekFind(boundary), { signedIn }))
  const [session, setSession] = useState<FindSession | null>(null)
  const scrolled = useRef(false)
  useEffect(() => {
    clearFind()
    const next = createFindSession({ signedIn, api: browserApi, restore })
    setSession(next)
    next.start()
    const onFocus = () => next.refreshFamily()
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      next.dispose()
    }
  }, [signedIn, restore])
  const initial = useMemo(() => initialFindState(signedIn, restore), [signedIn, restore])
  const getSnapshot = useCallback(() => (session ? session.getState() : initial), [session, initial])
  const subscribe = useMemo(() => (session ? session.subscribe : noopSubscribe), [session])
  const state = useSyncExternalStore(subscribe, getSnapshot, () => initial)
  const { side, family, children, sf, pf, sessions, players } = state
  const viewer: Viewer = useMemo(() => ({ signedIn, children }), [signedIn, children])
  const guardian = signedIn && isGuardian(viewer)
  const setS = (patch: Partial<SessionFilters>) => session?.patchSessions(patch)
  const setP = (patch: Partial<typeof pf>) => session?.patchPlayers(patch)
  const retry = () => session?.retry()
  const ready = (side === 'sessions' ? sessions : players).status === 'ready'
  useEffect(() => {
    if (!ready || scrolled.current || !restore) return
    scrolled.current = true
    if (restore.scrollY > 0) window.scrollTo(0, restore.scrollY)
  }, [ready, restore])
  const leave = () => holdFind(boundary, { side, sf, pf, scrollY: window.scrollY })
  const childName = children.find((c) => c.id === sf.childId)?.name ?? ''

  const sessionFilters = (
    <div className="space-y-2">
      <FilterRow label={C.what}>
        {WHAT_OPTIONS.map((o) => <Chip key={o.key} label={o.label} on={sf.what === o.key} onPick={() => setS({ what: o.key })} />)}
      </FilterRow>
      {family === 'ready' && (
        <>
          {guardian
            ? <FilterRow label={C.for}>{children.map((c) => <Chip key={c.id} label={c.name} on={sf.childId === c.id} onPick={() => setS({ childId: sf.childId === c.id ? null : c.id, anyLevel: false })} />)}</FilterRow>
            : <FilterRow label={C.for}>
                <Chip label={C.adults} on={sf.audience === 'adults'} onPick={() => setS({ audience: sf.audience === 'adults' ? null : 'adults' })} />
                <Chip label={C.kids} on={sf.audience === 'kids'} onPick={() => setS({ audience: sf.audience === 'kids' ? null : 'kids' })} />
              </FilterRow>}
          {showsLevel(viewer, sf) && (
            <FilterRow label={C.level}>
              <Chip label={guardian ? C.childLevel.replace('{name}', childName) : C.myLevel} on={!sf.anyLevel} onPick={() => setS({ anyLevel: false })} />
              <Chip label={C.any} on={sf.anyLevel} onPick={() => setS({ anyLevel: true })} />
            </FilterRow>
          )}
        </>
      )}
      <FilterRow label={C.when}>
        <PickChip label={dayLabel(sf.day)} title={C.day} on={sf.day !== null} onPick={(v) => setS({ day: v === null ? null : Number(v) })}
          options={[{ label: C.anyDay, value: null, selected: sf.day === null }, ...DAY_OPTIONS.map((d) => ({ label: d.label, value: String(d.day), selected: sf.day === d.day }))]} />
        <PickChip label={timeLabel(sf.time)} title={C.time} on={sf.time !== null} onPick={(v) => setS({ time: (v as SessionFilters['time']) ?? null })}
          options={[{ label: C.anyTime, value: null, selected: sf.time === null }, ...TIME_OPTIONS.map((t) => ({ label: t.label, value: t.key as string, selected: sf.time === t.key }))]} />
      </FilterRow>
      <FilterRow label={C.price}>
        <PickChip label={priceLabel(sf.max)} title={C.price} on={sf.max !== null} onPick={(v) => setS({ max: v === null ? null : Number(v) })}
          options={[{ label: C.anyPrice, value: null, selected: sf.max === null }, ...PRICE_OPTIONS.map((p) => ({ label: priceLabel(p), value: String(p), selected: sf.max === p }))]} />
      </FilterRow>
    </div>
  )

  const playerFilters = (
    <div className="space-y-2">
      <FilterRow label={C.role}>
        <Chip label="All" on={pf.role === null} onPick={() => setP({ role: null })} />
        {PLAYER_ROLES.map((r) => <Chip key={r.key} label={r.label} on={pf.role === r.key} onPick={() => setP({ role: r.key })} />)}
      </FilterRow>
      <FilterRow label={C.level}>
        <Chip label={C.any} on={pf.level === null} onPick={() => setP({ level: null })} />
        {PLAYER_LEVELS.map((l) => <Chip key={l.key} label={l.label} on={pf.level === l.key} onPick={() => setP({ level: l.key })} />)}
      </FilterRow>
      <FilterRow label={C.area}>
        <Chip label={C.any} on={pf.area === null} onPick={() => setP({ area: null })} />
        {PLAYER_AREAS.map((a) => <Chip key={a} label={a} on={pf.area === a} onPick={() => setP({ area: a })} />)}
      </FilterRow>
    </div>
  )

  const sessionLoad: Load<SessionsData> = family === 'failed' ? { status: 'failed' } : family === 'loading' ? { status: 'loading', data: null } : sessions
  const sessionList = (
    <Results load={sessionLoad} empty={C.sessionsEmpty} retry={retry} count={(d) => d.sessions.length} rows={(d) => <SessionRows cards={d.sessions} onLeave={leave} />} />
  )
  const near = players.status !== 'failed' && players.data ? nearHeading(players.data) : null
  const playerList = (
    <>
      {near && players.status === 'ready' && <h2 className="px-1 pb-1 pt-2 text-sm font-semibold text-muted-foreground">{near}</h2>}
      <Results load={players} empty={C.playersEmpty} retry={retry} count={(d) => d.results.length} rows={(d) => <PlayerRows players={d.results} onLeave={leave} />} />
    </>
  )

  return (
    <div className="space-y-4">
      <h1 className="text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{C.title}</h1>
      {signedIn && <FindTabs side={side} onSide={(next) => session?.setSide(next)} />}
      <div role={signedIn ? 'tabpanel' : undefined} id={signedIn ? PANEL_ID : undefined} aria-labelledby={signedIn ? tabLabelledBy(side) : undefined} className="space-y-4">
        {side === 'sessions' ? (
          <>
            <SearchField id="find-sessions-q" label={C.sessionsSearch} value={sf.q} onChange={(q) => setS({ q })} onEnter={() => session?.submit()} />
            {sf.q.trim() ? <>{sessionList}{sessionFilters}</> : <>{sessionFilters}{sessionList}</>}
          </>
        ) : (
          <>
            <SearchField id="find-players-q" label={C.playersSearch} value={pf.q} onChange={(q) => setP({ q })} onEnter={() => session?.submit()} />
            {pf.q.trim() ? <>{playerList}{playerFilters}</> : <>{playerFilters}{playerList}</>}
          </>
        )}
      </div>
    </div>
  )
}
