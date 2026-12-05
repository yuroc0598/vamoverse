import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarHref, calendarState, type CalendarView } from '@/lib/calendar-view'

export const GAP_OPTIONS = [0, 15, 30] as const

export type GapMinutes = (typeof GAP_OPTIONS)[number]

export interface GapSnapshot {
  gapMinutes: GapMinutes
  revision: number
}

export interface GapResponse {
  status: number
  payload: unknown
}

export type GapOutcome =
  | { kind: 'saved'; snapshot: GapSnapshot }
  | { kind: 'stale'; snapshot: GapSnapshot; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'denied' }
  | { kind: 'unknown' }

export type GapRead = { kind: 'read'; snapshot: GapSnapshot } | { kind: 'denied' } | { kind: 'unusable' }

export type GapPhase = 'idle' | 'saving' | 'checking' | 'unconfirmed' | 'denied'

export interface GapNote {
  tone: 'saved' | 'conflict' | 'error'
  text: string
}

export interface GapView {
  snapshot: GapSnapshot
  phase: GapPhase
  note: GapNote | null
}

export type GapSend = (name: 'availability.setGap' | 'availability.days', body: unknown) => Promise<GapResponse | null>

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
  if (!isGapMinutes(gapMinutes) || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null
  return { gapMinutes, revision }
}

const denial = (status: number) => status === 401 || status === 403

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

export const normalizedPayload = (value: unknown): Record<string, unknown> => record(value) ?? {}

const statusOf = (response: GapResponse): number => (typeof response.status === 'number' ? response.status : 0)

export function gapOutcome(response: GapResponse | null, sent: GapSnapshot, chosen: GapMinutes): GapOutcome {
  if (!response) return { kind: 'unknown' }
  const status = statusOf(response)
  const payload = normalizedPayload(response.payload)
  if (status >= 200 && status < 300) {
    const snapshot = snapshotOf(payload.data)
    const changed = record(payload.data)?.unchanged === false
    return snapshot && changed && snapshot.gapMinutes === chosen && snapshot.revision > sent.revision ? { kind: 'saved', snapshot } : { kind: 'unknown' }
  }
  if (denial(status)) return { kind: 'denied' }
  const error = record(payload.error)
  const details = record(error?.details)
  const message = typeof error?.message === 'string' ? error.message : ''
  if (status === 409 && details?.reason === 'stale_revision') {
    const snapshot = snapshotOf(details)
    return snapshot && snapshot.revision > sent.revision ? { kind: 'stale', snapshot, message } : { kind: 'unknown' }
  }
  if (status >= 400 && status < 500 && message) return { kind: 'refused', message }
  return { kind: 'unknown' }
}

export function readOutcome(response: GapResponse | null, known: GapSnapshot): GapRead {
  if (!response) return { kind: 'unusable' }
  const status = statusOf(response)
  if (denial(status)) return { kind: 'denied' }
  if (status < 200 || status >= 300) return { kind: 'unusable' }
  const snapshot = snapshotOf(normalizedPayload(response.payload).data)
  return snapshot && snapshot.revision >= known.revision ? { kind: 'read', snapshot } : { kind: 'unusable' }
}

export class GapController {
  private view: GapView
  private ticket = 0
  private busy = false
  private closed = false

  constructor(
    initial: GapSnapshot,
    private readonly today: string,
    private readonly chatBoundary: string | null,
    private readonly send: GapSend,
    private readonly emit: (view: GapView) => void,
  ) {
    this.view = { snapshot: initial, phase: 'idle', note: null }
  }

  get state(): GapView {
    return this.view
  }

  open(): void {
    this.closed = false
  }

  close(): void {
    this.closed = true
    this.ticket += 1
  }

  async choose(value: GapMinutes): Promise<void> {
    const { snapshot, phase } = this.view
    if (this.closed || this.busy || phase !== 'idle' || value === snapshot.gapMinutes) return
    this.busy = true
    const ticket = ++this.ticket
    this.set({ snapshot, phase: 'saving', note: null })
    try {
      const outcome = gapOutcome(await this.dispatch('availability.setGap', { gapMinutes: value, revision: snapshot.revision, range: { from: this.today, to: this.today }, chatBoundary: this.chatBoundary }), snapshot, value)
      if (!this.current(ticket)) return
      if (outcome.kind === 'saved') this.set({ snapshot: outcome.snapshot, phase: 'idle', note: { tone: 'saved', text: COACH_CALENDAR_COPY.gapSaved } })
      else if (outcome.kind === 'stale') this.set({ snapshot: outcome.snapshot, phase: 'idle', note: { tone: 'conflict', text: outcome.message } })
      else if (outcome.kind === 'refused') this.set({ snapshot, phase: 'idle', note: { tone: 'error', text: outcome.message } })
      else if (outcome.kind === 'denied') this.deny(snapshot)
      else await this.reread(ticket, snapshot)
    } finally {
      this.busy = false
    }
  }

  async check(): Promise<void> {
    if (this.closed || this.busy || this.view.phase !== 'unconfirmed') return
    this.busy = true
    const ticket = ++this.ticket
    try {
      await this.reread(ticket, this.view.snapshot)
    } finally {
      this.busy = false
    }
  }

  private async reread(ticket: number, known: GapSnapshot): Promise<void> {
    this.set({ snapshot: known, phase: 'checking', note: null })
    const read = readOutcome(await this.dispatch('availability.days', { from: this.today, to: this.today, chatBoundary: this.chatBoundary }), known)
    if (!this.current(ticket)) return
    if (read.kind === 'read') this.set({ snapshot: read.snapshot, phase: 'idle', note: { tone: 'error', text: COACH_CALENDAR_COPY.gapUnconfirmed } })
    else if (read.kind === 'denied') this.deny(known)
    else this.set({ snapshot: known, phase: 'unconfirmed', note: { tone: 'error', text: COACH_CALENDAR_COPY.gapUnavailable } })
  }

  private async dispatch(name: 'availability.setGap' | 'availability.days', body: unknown): Promise<GapResponse | null> {
    try {
      return await this.send(name, body)
    } catch {
      return null
    }
  }

  private deny(snapshot: GapSnapshot): void {
    this.set({ snapshot, phase: 'denied', note: { tone: 'error', text: COACH_CALENDAR_COPY.gapSessionChanged } })
  }

  private current(ticket: number): boolean {
    return !this.closed && ticket === this.ticket
  }

  private set(view: GapView): void {
    this.view = view
    if (!this.closed) this.emit(view)
  }
}
