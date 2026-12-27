import type { DayModel, GridItem } from './calendar-grid/model'
import { movesTime } from './calendar-scope'
import { GRID_FILL as GRID, TYPE_DASHED, TYPE_EDGE } from './calendar-type-color'

export type DayScopeKey = 'all' | 'teach' | 'play'

export interface DayScopeChip { key: DayScopeKey; label: string }


export function reconcileScope(scopes: readonly DayScopeChip[], picked: string | null | undefined): DayScopeKey {
  return picked && picked !== 'all' && scopes.some((s) => s.key === picked) ? (picked as DayScopeKey) : 'all'
}

export const inScope = (scope: DayScopeKey, side: string | null | undefined): boolean => scope === 'all' || (scope === 'teach' ? side === 'teach' : side === 'play')

export function scopedModel(model: DayModel, scope: DayScopeKey): DayModel {
  if (scope === 'all' || model.status !== 'ok') return model
  const items = model.items.filter((i) => inScope(scope, i.side))
  if (scope === 'teach') return { ...model, items }
  return { ...model, items, busy: [], availability: { ...model.availability, spans: [] } }
}

export const confirmedTeaching = (item: GridItem): boolean => item.kind !== 'busy' && !item.cancelled && item.side === 'teach' && item.state === 'confirmed'

const GRID_FILL: Partial<Record<GridItem['kind'], string>> = {
  lesson: GRID.lesson, group: GRID.group, hitting: GRID.hitting, camp: GRID.camp, tournament: GRID.tournament,
}
const GRID_EDGE: Partial<Record<GridItem['kind'], string>> = {
  lesson: TYPE_EDGE.lesson, group: TYPE_EDGE.group, hitting: TYPE_EDGE.hitting, camp: TYPE_EDGE.camp, tournament: TYPE_EDGE.tournament,
}
const GRID_DASHED: Partial<Record<GridItem['kind'], string>> = {
  lesson: TYPE_DASHED.lesson, group: TYPE_DASHED.group, hitting: TYPE_DASHED.hitting, camp: TYPE_DASHED.camp, tournament: TYPE_DASHED.tournament,
}

export const dayToneOf = (item: GridItem, edge = true): string | null => {
  if (item.kind === 'busy' || item.cancelled) return null
  if (item.side !== 'teach' && item.side !== 'play') return null
  if (item.state !== 'confirmed' && item.state !== 'pending') return null
  const play = item.side === 'play'
  const fill = play ? GRID.lesson : GRID_FILL[item.kind]
  if (!fill) return null
  if (movesTime(item.pendingMove)) return `${GRID_DASHED[play ? 'lesson' : item.kind] ?? 'border border-dashed'} ${fill}`
  return `${fill} ${edge ? (play ? TYPE_EDGE.lesson : GRID_EDGE[item.kind] ?? '') : ''}`.trim()
}

const held: { signature: string; key: DayScopeKey }[] = []

export function holdScope(signature: string, key: DayScopeKey): void {
  held.length = 0
  held.push({ signature, key })
}

export function heldScope(signature: string): DayScopeKey | null {
  const hit = held[0]
  if (!hit) return null
  if (hit.signature !== signature) { held.length = 0; return null }
  return hit.key
}

export const writesAllowed = (scope: DayScopeKey): boolean => scope !== 'play'

export interface Surface { mode: string | null; draft: unknown; blockDraft: unknown; target: unknown; slot: unknown }

export const surfaceOpen = (s: Surface): boolean => s.mode !== null || s.draft !== null || s.blockDraft !== null || s.target !== null || s.slot !== null

export const dismissForScope = (input: { scope: DayScopeKey; busy: boolean; surface: Surface }): boolean => !writesAllowed(input.scope) && !input.busy && surfaceOpen(input.surface)
