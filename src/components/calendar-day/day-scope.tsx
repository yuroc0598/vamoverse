'use client'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { heldScope, holdScope, reconcileScope, type DayScopeChip, type DayScopeKey } from '@/lib/calendar-day-scope'
import { EmeraldPage } from '@/components/emerald/page'
import { epChip } from '@/components/emerald/styles'

const ScopeContext = createContext<DayScopeKey>('all')

export const useDayScope = (): DayScopeKey => useContext(ScopeContext)

function ScopeChips({ scopes, selected, onPick }: { scopes: DayScopeChip[]; selected: DayScopeKey; onPick: (key: DayScopeKey) => void }) {
  if (scopes.length < 2) return null
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
      {scopes.map((s) => (
        <button key={s.key} type="button" aria-pressed={selected === s.key} onClick={() => onPick(s.key)} className={epChip({ surface: 'green', selected: selected === s.key })}>
          {s.label}
        </button>
      ))}
    </div>
  )
}

export function DayScopeProvider({ scopes, signature, frame, children }: { scopes: DayScopeChip[]; signature: string; frame?: { actions: ReactNode; tabs: ReactNode; nav: ReactNode }; children: ReactNode }) {
  const [picked, setPicked] = useState<string | null>(() => heldScope(signature))
  const selected = reconcileScope(scopes, picked)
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
