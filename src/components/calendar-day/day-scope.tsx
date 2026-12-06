'use client'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { heldScope, holdScope, reconcileScope, type DayScopeChip, type DayScopeKey } from '@/lib/calendar-day-scope'
import { cn } from '@/lib/utils'

const ScopeContext = createContext<DayScopeKey>('all')

export const useDayScope = (): DayScopeKey => useContext(ScopeContext)

export function DayScopeProvider({ scopes, signature, children }: { scopes: DayScopeChip[]; signature: string; children: ReactNode }) {
  const [picked, setPicked] = useState<string | null>(() => heldScope(signature))
  const selected = reconcileScope(scopes, picked)
  return (
    <ScopeContext.Provider value={selected}>
      {scopes.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {scopes.map((s) => (
            <button key={s.key} type="button" aria-pressed={selected === s.key} onClick={() => { holdScope(signature, s.key); setPicked(s.key) }}
              className={cn('min-h-11 rounded-lg border px-[9px] py-1.5 text-[12.5px] font-semibold', selected === s.key ? 'border-[#9a3412] bg-[#fff2e9] text-[#9a3412]' : 'border-[#d5d5d9] bg-white text-[#19191b]')}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      {children}
    </ScopeContext.Provider>
  )
}

export function ScopedNode({ nodes }: { nodes: Record<DayScopeKey, ReactNode> }) {
  return <>{nodes[useDayScope()]}</>
}
