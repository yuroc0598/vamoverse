"use client"
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { call } from '@/lib/client/api'
import {
  createFence, dayLabel, DAY_OPTIONS, EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, FIND_R4_COPY as C, firstName, isGuardian, nearHeading, PLAYER_AREAS, PLAYER_LEVELS, PLAYER_ROLES,
  playersInput, PRICE_OPTIONS, priceLabel, reconcileChild, sessionsInput, showsLevel, timeLabel, TIME_OPTIONS, WHAT_OPTIONS,
  type Child, type FindSide, type PlayerFilters, type SessionFilters, type Viewer,
} from '@/lib/find-r4'
import type { CommandOutput } from '@/server/commands/registry'
import { Chip, FilterRow, FindTabs, PANEL_ID, PickChip, PlayerRows, SessionRows, tabLabelledBy } from './find-parts'

type Load<T> = { status: 'loading'; data: T | null } | { status: 'ready'; data: T } | { status: 'failed' }

type SessionsData = CommandOutput<'find.search'>
type PlayersData = CommandOutput<'players.search'>

const SEARCH_DELAY = 220

function sameChildren(a: readonly Child[], b: readonly Child[]): boolean {
  return a.length === b.length && a.every((c, i) => c.id === b[i].id && c.name === b[i].name)
}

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
          <button type="button" onClick={retry} className="min-h-11 rounded-lg border border-[#d5d5d9] bg-white px-4 text-sm font-medium">{C.tryAgain}</button>
        </div>
      )}
      {load.status === 'loading' && !data && <p role="status" className="px-1 py-2 text-sm text-muted-foreground">{C.searching}</p>}
      {data && (count(data) === 0
        ? (load.status === 'ready' && <p className="px-1 py-2 text-sm text-muted-foreground">{empty}</p>)
        : rows(data))}
    </div>
  )
}

export function FindScreen({ signedIn }: { signedIn: boolean }) {
  const [side, setSide] = useState<FindSide>('sessions')
  const [family, setFamily] = useState<'loading' | 'ready' | 'failed'>(signedIn ? 'loading' : 'ready')
  const [children, setChildren] = useState<Child[]>([])
  const [sf, setSf] = useState<SessionFilters>(EMPTY_SESSION_FILTERS)
  const [pf, setPf] = useState<PlayerFilters>(EMPTY_PLAYER_FILTERS)
  const [sessions, setSessions] = useState<Load<SessionsData>>({ status: 'loading', data: null })
  const [players, setPlayers] = useState<Load<PlayersData>>({ status: 'loading', data: null })
  const [nonce, setNonce] = useState(0)
  const sessionFence = useRef(createFence())
  const playerFence = useRef(createFence())
  const lastSessionQ = useRef('')
  const lastPlayerQ = useRef('')
  const viewer: Viewer = useMemo(() => ({ signedIn, children }), [signedIn, children])

  useEffect(() => {
    if (!signedIn) return
    let live = true
    const load = () => {
      call('family.list', {}).then((rows) => {
        if (!live) return
        const kids = rows.filter((r) => r.guardianUserId).map((r) => ({ id: r.id, name: firstName(r.displayName) }))
        setChildren((prev) => (sameChildren(prev, kids) ? prev : kids))
        setSf((f) => reconcileChild(f, kids))
        setFamily('ready')
      }).catch(() => { if (live) setFamily((f) => (f === 'ready' ? f : 'failed')) })
    }
    load()
    window.addEventListener('focus', load)
    return () => { live = false; window.removeEventListener('focus', load) }
  }, [signedIn, nonce])

  const sessionsKey = JSON.stringify(sessionsInput(sf, viewer))
  useEffect(() => {
    if (side !== 'sessions' || family !== 'ready') return
    const fence = sessionFence.current
    const token = fence.next()
    const delay = sf.q === lastSessionQ.current ? 0 : SEARCH_DELAY
    lastSessionQ.current = sf.q
    setSessions((s) => ({ status: 'loading', data: s.status === 'failed' ? null : s.data }))
    const wait = setTimeout(() => {
      call('find.search', JSON.parse(sessionsKey)).then((data) => { if (fence.current(token)) setSessions({ status: 'ready', data }) })
        .catch(() => { if (fence.current(token)) setSessions({ status: 'failed' }) })
    }, delay)
    return () => { clearTimeout(wait); fence.cancel() }
  }, [sessionsKey, side, family, nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  const playersKey = JSON.stringify(playersInput(pf))
  useEffect(() => {
    if (side !== 'players' || !signedIn) return
    const fence = playerFence.current
    const token = fence.next()
    const delay = pf.q === lastPlayerQ.current ? 0 : SEARCH_DELAY
    lastPlayerQ.current = pf.q
    setPlayers((s) => ({ status: 'loading', data: s.status === 'failed' ? null : s.data }))
    const wait = setTimeout(() => {
      call('players.search', JSON.parse(playersKey)).then((data) => { if (fence.current(token)) setPlayers({ status: 'ready', data }) })
        .catch(() => { if (fence.current(token)) setPlayers({ status: 'failed' }) })
    }, delay)
    return () => { clearTimeout(wait); fence.cancel() }
  }, [playersKey, side, signedIn, nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  const retry = () => setNonce((n) => n + 1)
  const guardian = signedIn && isGuardian(viewer)
  const setS = (patch: Partial<SessionFilters>) => setSf((f) => ({ ...f, ...patch }))
  const setP = (patch: Partial<PlayerFilters>) => setPf((f) => ({ ...f, ...patch }))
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
    <Results load={sessionLoad} empty={C.sessionsEmpty} retry={retry} count={(d) => d.sessions.length} rows={(d) => <SessionRows cards={d.sessions} />} />
  )
  const near = players.status !== 'failed' && players.data ? nearHeading(players.data) : null
  const playerList = (
    <>
      {near && players.status === 'ready' && <h2 className="px-1 pb-1 pt-2 text-sm font-semibold text-muted-foreground">{near}</h2>}
      <Results load={players} empty={C.playersEmpty} retry={retry} count={(d) => d.results.length} rows={(d) => <PlayerRows players={d.results} />} />
    </>
  )

  return (
    <div className="space-y-4">
      <h1 className="text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{C.title}</h1>
      {signedIn && <FindTabs side={side} onSide={setSide} />}
      <div role={signedIn ? 'tabpanel' : undefined} id={signedIn ? PANEL_ID : undefined} aria-labelledby={signedIn ? tabLabelledBy(side) : undefined} className="space-y-4">
        {side === 'sessions' ? (
          <>
            <SearchField id="find-sessions-q" label={C.sessionsSearch} value={sf.q} onChange={(q) => setS({ q })} onEnter={() => { lastSessionQ.current = sf.q; retry() }} />
            {sf.q.trim() ? <>{sessionList}{sessionFilters}</> : <>{sessionFilters}{sessionList}</>}
          </>
        ) : (
          <>
            <SearchField id="find-players-q" label={C.playersSearch} value={pf.q} onChange={(q) => setP({ q })} onEnter={() => { lastPlayerQ.current = pf.q; retry() }} />
            {pf.q.trim() ? <>{playerList}{playerFilters}</> : <>{playerFilters}{playerList}</>}
          </>
        )}
      </div>
    </div>
  )
}
