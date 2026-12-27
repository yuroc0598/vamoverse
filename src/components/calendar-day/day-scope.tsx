'use client'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { heldScope, holdScope, reconcileScope, type DayScopeChip, type DayScopeKey } from '@/lib/calendar-day-scope'
import { CALENDAR_SCOPE_COOKIE } from '@/lib/calendar-view'
import { EmeraldPage } from '@/components/emerald/page'
import { epChip } from '@/components/emerald/styles'

const ScopeContext = createContext<DayScopeKey>('all')

export const useDayScope = (): DayScopeKey => useContext(ScopeContext)

function ScopeChips({ scopes, selected, onPick }: { scopes: DayScopeChip[]; selected: DayScopeKey; onPick: (key: DayScopeKey) => void }) {
  if (scopes.length < 2) return null
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
      {scopes.map((s) => (
        <button key={s.key} type="button" aria-pressed={selected === s.key} onClick={() => onPick(s.key)} className={epChip({ surface: 'green', selected: selected === s.key, className: "relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" })}>
          {s.label}
        </button>
      ))}
    </div>
  )
}

export function DayScopeProvider({ scopes, signature, frame, children, initial = null }: { scopes: DayScopeChip[]; signature: string; frame?: { actions: ReactNode; tabs: ReactNode; nav: ReactNode }; children: ReactNode; initial?: string | null }) {
  const [picked, setPicked] = useState<string | null>(() => heldScope(signature) ?? initial)
  const selected = reconcileScope(scopes, picked)
  useEffect(() => {
    document.cookie = `${CALENDAR_SCOPE_COOKIE}=${selected}; path=/; max-age=31536000; samesite=lax`
  }, [selected])
  const chips = <ScopeChips scopes={scopes} selected={selected} onPick={(key) => { holdScope(signature, key); setPicked(key) }} />
  return (
    <ScopeContext.Provider value={selected}>
      {frame
        ? <EmeraldPage title="Calendar" size="calendar" actions={frame.actions} controls={<>{frame.tabs}{chips}{frame.nav}</>}>{children}</EmeraldPage>
        : <>{chips}{children}</>}
    </ScopeContext.Provider>
  )
}

export function ScopedNode({ nodes }: { nodes: Record<DayScopeKey, ReactNode> }) {
  return <>{nodes[useDayScope()]}</>
}
