import { LEVEL_GATE_COPY, TIER_LABELS, type LevelSystem, type Tier } from '@/lib/format'

export const ADD_YOUR_LEVEL = 'Add your level'

export const addLevelHref = (next: string): string => `/level?add=1&next=${encodeURIComponent(next)}`

export type LevelRefKind = 'session' | 'series' | 'booking'

export interface LevelRef {
  kind: LevelRefKind
  id: string
  token?: string
}

export function parseLevelRef(next: string): LevelRef | null {
  let path = ''
  let query = ''
  try {
    const url = new URL(next, 'http://local')
    if (url.origin !== 'http://local') return null
    path = url.pathname
    query = url.search
  } catch {
    return null
  }
  const match = /^\/(s|series|b)\/([^/?#]+)/.exec(path)
  if (!match) return null
  const kind = match[1] === 's' ? 'session' : match[1] === 'series' ? 'series' : 'booking'
  const ref: LevelRef = { kind, id: decodeURIComponent(match[2]) }
  if (kind === 'booking') {
    const token = new URLSearchParams(query).get('t')
    if (token) ref.token = token
  }
  return ref
}

const levelNumber = (system: LevelSystem, value: number): string => (system === 'ntrp' ? value.toFixed(1) : String(value))

export function levelGateRange(system: LevelSystem | null, min: number | null, max: number | null): string | null {
  if (!system || (min === null && max === null)) return null
  const name = system.toUpperCase()
  if (min !== null && max !== null) return `${name} ${levelNumber(system, min)}–${levelNumber(system, max)}`
  return min !== null ? `${name} ${levelNumber(system, min)}+` : `${name} up to ${levelNumber(system, max as number)}`
}

export function levelGateLine(title: string | null, system: LevelSystem | null, min: number | null, max: number | null, tiers: readonly Tier[] | null): string | null {
  if (!title) return null
  const range = levelGateRange(system, min, max) ?? (tiers?.length ? tiers.map((t) => TIER_LABELS[t]).join(', ') : null)
  if (!range) return null
  return LEVEL_GATE_COPY.forClass.replace('{title}', title).replace('{range}', range)
}
