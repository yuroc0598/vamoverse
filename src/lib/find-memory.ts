import {
  EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, PLAYER_AREAS, PLAYER_LEVELS, PLAYER_ROLES, PRICE_OPTIONS, TIME_OPTIONS, WHAT_OPTIONS,
  type FindSide, type PlayerFilters, type SessionFilters,
} from './find-r4'

export interface FindSnapshot { side: FindSide; sf: SessionFilters; pf: PlayerFilters; scrollY: number }

interface Held { boundary: string; at: number; snapshot: FindSnapshot }

export const HOLD_MS = 30 * 60 * 1000

let held: Held | null = null

export function holdFind(boundary: string, snapshot: FindSnapshot, now = Date.now()): void {
  held = { boundary, at: now, snapshot }
}

export function clearFind(): void {
  held = null
}

export function peekFind(boundary: string, now = Date.now()): FindSnapshot | null {
  if (!held) return null
  if (held.boundary !== boundary || now - held.at > HOLD_MS) {
    held = null
    return null
  }
  return held.snapshot
}

const text = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 80) : '')

export function restoreSnapshot(raw: FindSnapshot | null, viewer: { signedIn: boolean }): FindSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const sf = (raw.sf ?? {}) as Partial<SessionFilters>
  const pf = (raw.pf ?? {}) as Partial<PlayerFilters>
  const civil = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  let dateFrom = civil(sf.dateFrom)
  let dateTo = civil(sf.dateTo)
  if ((dateFrom === null) !== (dateTo === null) || (dateFrom !== null && dateTo !== null && dateTo < dateFrom)) { dateFrom = null; dateTo = null }
  const max = PRICE_OPTIONS.find((p) => p === sf.max) ?? null
  const scroll = typeof raw.scrollY === 'number' && Number.isFinite(raw.scrollY) && raw.scrollY > 0 ? Math.min(Math.round(raw.scrollY), 100000) : 0
  return {
    side: raw.side === 'players' && viewer.signedIn ? 'players' : 'sessions',
    sf: {
      ...EMPTY_SESSION_FILTERS,
      q: text(sf.q),
      what: WHAT_OPTIONS.find((o) => o.key === sf.what)?.key ?? 'all',
      dateFrom,
      dateTo,
      time: TIME_OPTIONS.find((t) => t.key === sf.time)?.key ?? null,
      max,
      anyLevel: sf.anyLevel !== false,
      audience: sf.audience === 'adults' || sf.audience === 'kids' ? sf.audience : null,
      childId: viewer.signedIn && typeof sf.childId === 'string' && sf.childId.length <= 80 ? sf.childId : null,
      meOnly: viewer.signedIn && sf.meOnly === true,
    },
    pf: {
      ...EMPTY_PLAYER_FILTERS,
      q: text(pf.q),
      role: PLAYER_ROLES.find((r) => r.key === pf.role)?.key ?? null,
      level: PLAYER_LEVELS.find((l) => l.key === pf.level)?.key ?? null,
      area: PLAYER_AREAS.find((a) => a === pf.area) ?? null,
    },
    scrollY: scroll,
  }
}
