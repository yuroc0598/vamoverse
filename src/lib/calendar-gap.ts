import { calendarHref, calendarState, type CalendarView } from '@/lib/calendar-view'

export const GAP_OPTIONS = [0, 15, 30] as const

export type GapMinutes = (typeof GAP_OPTIONS)[number]

export interface GapSnapshot {
  gapMinutes: GapMinutes
  revision: number
}

export interface GapPayload {
  data?: unknown
  error?: { message?: string; code?: string; details?: Record<string, unknown> }
}

export interface GapResponse {
  status: number
  payload: GapPayload
}

export type GapOutcome =
  | { kind: 'saved'; snapshot: GapSnapshot }
  | { kind: 'stale'; snapshot: GapSnapshot; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'unknown' }

const VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']

const DAY = /^\d{4}-\d{2}-\d{2}$/

export const isGapMinutes = (value: unknown): value is GapMinutes => GAP_OPTIONS.includes(value as GapMinutes)

export function calendarGapHref({ view, date }: { view: CalendarView; date: string }): string {
  return `/calendar/gap?${new URLSearchParams({ view, date }).toString()}`
}

export function calendarReturnHref(params: { view?: unknown; date?: unknown }, today: string): string {
  const view = typeof params.view === 'string' && VIEWS.includes(params.view as CalendarView) ? params.view : undefined
  const date = typeof params.date === 'string' && DAY.test(params.date) && !Number.isNaN(Date.parse(params.date)) ? params.date : undefined
  const state = calendarState({ view, date }, { today, saved: null, fallback: 'week', available: VIEWS })
  return calendarHref({ ...(view ? { view: state.view } : {}), ...(date ? { date: state.date } : {}) })
}

export function snapshotOf(value: unknown): GapSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const { gapMinutes, revision } = value as Record<string, unknown>
  if (!isGapMinutes(gapMinutes) || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return null
  return { gapMinutes, revision }
}

export function gapOutcome(response: GapResponse | null, sent: GapSnapshot, chosen: GapMinutes): GapOutcome {
  if (!response) return { kind: 'unknown' }
  const { status, payload } = response
  if (status >= 200 && status < 300) {
    const snapshot = snapshotOf(payload.data)
    return snapshot && snapshot.gapMinutes === chosen && snapshot.revision >= sent.revision ? { kind: 'saved', snapshot } : { kind: 'unknown' }
  }
  const details = payload.error?.details
  if (status === 409 && details?.reason === 'stale_revision') {
    const snapshot = snapshotOf(details)
    return snapshot && snapshot.revision >= sent.revision ? { kind: 'stale', snapshot, message: payload.error?.message || '' } : { kind: 'unknown' }
  }
  if (status >= 400 && status < 500 && payload.error?.message) return { kind: 'refused', message: payload.error.message }
  return { kind: 'unknown' }
}

export function readSnapshot(response: GapResponse | null, known: GapSnapshot): GapSnapshot | null {
  if (!response || response.status < 200 || response.status >= 300) return null
  const snapshot = snapshotOf(response.payload.data)
  return snapshot && snapshot.revision >= known.revision ? snapshot : null
}
