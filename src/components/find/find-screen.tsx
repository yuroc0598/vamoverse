"use client"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { User } from 'lucide-react'
import { EmeraldPage } from '@/components/emerald/page'
import { EpButton, EpSearch } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { listPlayers, search, searchPeople } from '@/api/sdk.gen'
import {
  FIND_R4_COPY as C, isGuardian, levelChipLabel, nearHeading, pickWho, PLAYER_AREAS, PLAYER_LEVELS, PLAYER_ROLES,
  PRICE_OPTIONS, priceLabel, showsLevel, timeLabel, TIME_OPTIONS, visibleSessions,
  type SessionFilters, type Viewer,
} from '@/lib/find-r4'
import { clearFind, holdFind, peekFind, restoreSnapshot, type FindSnapshot } from '@/lib/find-memory'
import { createFindSession, initialFindState, type FindApi, type FindSession, type Load, type SessionsData } from '@/lib/find-session'
import type { FindStart } from '@/lib/find-start'
import { cn } from '@/lib/utils'
import { Chip, DayChip, FilterRow, FiltersToggle, FindTabs, MoreMenu, PANEL_ID, PickChip, playerFilterCount, PlayerRows, sessionFilterCount, SessionRows, tabLabelledBy, WhatChips, WhoRow } from './find-parts'

const browserApi: FindApi = {
  familyList: () => send(listPlayers, {}).then((answer) => answer.items),
  findSearch: (input) => send(search, { query: input }),
  playersSearch: (input) => send(searchPeople, { body: input }),
}

const REFRESH_GAP = 1500

function SearchField({ id, label, value, onChange, onEnter }: { id: string; label: string; value: string; onChange: (value: string) => void; onEnter: () => void }) {
  return (
    <form role="search" autoComplete="off" onSubmit={(e) => { e.preventDefault(); onEnter() }}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <EpSearch id={id} value={value} placeholder={label} maxLength={80} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search"
        onChange={(e) => onChange(e.target.value)} />
    </form>
  )
}

function Results<T>({ load, empty, retry, rows, count }: { load: Load<T>; empty: string; retry: () => void; rows: (data: T) => ReactNode; count: (data: T) => number }) {
  const data = load.status === 'failed' ? null : load.data
  return (
    <div aria-live="polite" aria-busy={load.status === 'loading'}>
      {load.status === 'failed' && (
        <div role="alert" className="space-y-2 px-1 py-2">
          <p className={cn('text-sm', EP.text.title)}>{C.failed}</p>
          <EpButton surface="sheet" variant="primary" onClick={retry}>{C.tryAgain}</EpButton>
        </div>
      )}
      {load.status === 'loading' && !data && <p role="status" className={cn('px-1 py-2 text-sm', EP.text.secondary)}>{C.searching}</p>}
      {data && (count(data) === 0
        ? (load.status === 'ready' && <p className={cn('px-1 py-2 text-sm', EP.text.secondary)}>{empty}</p>)
        : rows(data))}
    </div>
  )
}


export function FindScreen({ signedIn, boundary, today, start = null }: { signedIn: boolean; boundary: string; today: string; start?: FindStart | null }) {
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
  return <FindWorkspace key={boundary} signedIn={signedIn} boundary={boundary} today={today} start={start} />
}

const noopSubscribe = () => () => {}

function FindWorkspace({ signedIn, boundary, today, start }: { signedIn: boolean; boundary: string; today: string; start: FindStart | null }) {
  const [restore] = useState<FindSnapshot | null>(() => restoreSnapshot(peekFind(boundary), { signedIn }))
  const [opened] = useState(start)
  const first = restore ?? opened
  const onlyChild = restore === null && opened?.onlyChild === true
  const [session, setSession] = useState<FindSession | null>(null)
  const scrolled = useRef(false)
  useEffect(() => {
    clearFind()
    const next = createFindSession({ signedIn, api: browserApi, restore: first, onlyChild })
    setSession(next)
    next.start()
    const onFocus = () => next.refreshFamily()
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      next.dispose()
    }
  }, [signedIn, first, onlyChild])
  const initial = useMemo(() => initialFindState(signedIn, first), [signedIn, first])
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
  // CTO: Filters start collapsed on fresh entry and on tab change. A restored
  // entry with selected values opens so nothing held is hidden.
  const [filtersOpen, setFiltersOpen] = useState(() => sessionFilterCount(initial.sf) + playerFilterCount(initial.pf) > 0)
  const switchSide = (next: typeof side) => {
    if (next !== side) setFiltersOpen(false)
    session?.setSide(next)
  }
  const filterCount = side === 'sessions' ? sessionFilterCount(sf) : playerFilterCount(pf)
  const toggleFilters = () => setFiltersOpen((v) => !v)

  const child = children.find((c) => c.id === sf.childId) ?? null
  const childChip = (name: string) => (<span className="inline-flex items-center gap-1"><User className="h-3.5 w-3.5" aria-hidden />{name}</span>)

  const sessionFilters = (
    <>
      {family === 'ready' && (
        <>
          {guardian
            ? <FilterRow label={C.for}>{children.map((c) => <Chip key={c.id} label={childChip(c.name)} on={sf.childId === c.id} onPick={() => setS(pickWho(sf, children, c.id))} />)}</FilterRow>
            : <FilterRow label={C.for}>
                <Chip label={C.adults} on={sf.audience === 'adults'} onPick={() => setS({ audience: sf.audience === 'adults' ? null : 'adults' })} />
                <Chip label={C.kids} on={sf.audience === 'kids'} onPick={() => setS({ audience: sf.audience === 'kids' ? null : 'kids' })} />
              </FilterRow>}
          {showsLevel(viewer, sf) && (
            <FilterRow label={C.level}>
              <Chip label={levelChipLabel(child, sf.meOnly, guardian)} on={!sf.anyLevel} onPick={() => setS({ anyLevel: false })} />
              <Chip label={C.allLevels} on={sf.anyLevel} onPick={() => setS({ anyLevel: true })} />
            </FilterRow>
          )}
        </>
      )}
      <FilterRow label={C.when}>
        <DayChip from={sf.dateFrom} to={sf.dateTo} today={today} onPick={(dateFrom, dateTo) => setS({ dateFrom, dateTo })} />
        <PickChip label={timeLabel(sf.time)} title={C.time} on={sf.time !== null} onPick={(v) => setS({ time: (v as SessionFilters['time']) ?? null })}
          options={[{ label: C.anyTime, value: null, selected: sf.time === null }, ...TIME_OPTIONS.map((t) => ({ label: t.label, value: t.key as string, selected: sf.time === t.key }))]} />
      </FilterRow>
      <FilterRow label={C.price}>
        <PickChip label={priceLabel(sf.max)} title={C.price} on={sf.max !== null} onPick={(v) => setS({ max: v === null ? null : Number(v) })}
          options={[{ label: C.anyPrice, value: null, selected: sf.max === null }, ...PRICE_OPTIONS.map((p) => ({ label: priceLabel(p), value: String(p), selected: sf.max === p }))]} />
      </FilterRow>
    </>
  )

  const playerFilters = (
    <>
      <FilterRow label={C.level}>
        <Chip label={C.any} on={pf.level === null} onPick={() => setP({ level: null })} />
        {PLAYER_LEVELS.map((l) => <Chip key={l.key} label={l.label} on={pf.level === l.key} onPick={() => setP({ level: l.key })} />)}
      </FilterRow>
      <FilterRow label={C.area}>
        <Chip label={C.any} on={pf.area === null} onPick={() => setP({ area: null })} />
        {PLAYER_AREAS.slice(0, 2).map((a) => <Chip key={a} label={a} on={pf.area === a} onPick={() => setP({ area: a })} />)}
        {PLAYER_AREAS.length > 2 && <MoreMenu options={PLAYER_AREAS.slice(2).map((a) => ({ key: a, label: a }))} value={pf.area} onPick={(area) => setP({ area })} />}
      </FilterRow>
    </>
  )

  const roleChips = (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={C.role}>
      <Chip label="All" on={pf.role === null} onPick={() => setP({ role: null })} />
      {PLAYER_ROLES.map((r) => <Chip key={r.key} label={r.label} on={pf.role === r.key} onPick={() => setP({ role: r.key })} />)}
    </div>
  )

  const sessionLoad: Load<SessionsData> = family === 'failed' ? { status: 'failed' } : family === 'loading' ? { status: 'loading', data: null } : sessions
  const whoSelector = guardian && family === 'ready' ? (
    <WhoRow kids={children} meOnly={sf.meOnly} childId={sf.childId}
      onMe={() => setS(pickWho(sf, children, null))}
      onChild={(id) => setS(pickWho(sf, children, id))} />
  ) : null
  const sessionList = (
    <Results load={sessionLoad} empty={C.sessionsEmpty} retry={retry} count={(d) => visibleSessions(d.sessions).length} rows={(d) => <SessionRows cards={visibleSessions(d.sessions)} childIds={children.map((c) => c.id)} forPlayerId={sf.childId} onLeave={leave} />} />
  )
  const near = players.status !== 'failed' && players.data ? nearHeading(players.data) : null
  const playerList = (
    <>
      {near && players.status === 'ready' && <h2 className={cn('pb-1 text-sm font-bold', EP.text.title)}>{near}</h2>}
      <Results load={players} empty={C.playersEmpty} retry={retry} count={(d) => d.results.length} rows={(d) => <PlayerRows players={d.results} onLeave={leave} />} />
    </>
  )

  const controls = (
    <>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {side === 'sessions'
            ? <SearchField id="find-sessions-q" label={C.sessionsSearch} value={sf.q} onChange={(q) => setS({ q })} onEnter={() => session?.submit()} />
            : <SearchField id="find-players-q" label={C.playersSearch} value={pf.q} onChange={(q) => setP({ q })} onEnter={() => session?.submit()} />}
        </div>
        <FiltersToggle open={filtersOpen} count={filterCount} onToggle={toggleFilters} />
      </div>
      {side === 'sessions' ? <WhatChips value={sf.what} onPick={(what) => setS({ what })} /> : roleChips}
      {filtersOpen && <div className="space-y-3">{side === 'sessions' ? sessionFilters : playerFilters}</div>}
    </>
  )

  return (
    <EmeraldPage title={C.title} actions={signedIn ? <FindTabs side={side} onSide={switchSide} /> : undefined} controls={controls}>
      <div role={signedIn ? 'tabpanel' : undefined} id={signedIn ? PANEL_ID : undefined} aria-labelledby={signedIn ? tabLabelledBy(side) : undefined}>
        {side === 'sessions' ? <>{whoSelector}{sessionList}</> : playerList}
      </div>
    </EmeraldPage>
  )
}
