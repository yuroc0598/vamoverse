import type { AvailabilityDay, AvailabilityRead } from '@/server/modules/availability/derive'
import { apiUrl } from '@/lib/client/api'
import { activityHeaders, newId } from '@/lib/client/activity'
import { CALENDAR_DRAFT_COPY } from './copy'
import type { CourtChoice, FieldName } from './form'

export interface RefreshRange {
  from: string
  to: string
}

interface Common {
  revision: number
  role: 'private' | 'hitting' | null
}

export type AddInput = Common & { date: string; startsAt: string; endsAt: string; recurrence: 'once' | 'weekly'; court: CourtChoice }
export type EditInput = Common & { occurrenceRef: string; scope: 'once' | 'every_week'; visible: { startsAt: string; endsAt: string }; next: { startsAt: string; endsAt: string }; court: CourtChoice }
export type BlockInput = Common & { date: string; startsAt: string; endsAt: string; recurrence: 'once' | 'weekly'; until?: string; note?: string; range?: RefreshRange }
export type RemoveInput = Common & { occurrenceRef: string; scope: 'once' | 'every_week'; visible: { startsAt: string; endsAt: string } }

export type WriteOutcome =
  | { ok: true; unchanged: boolean; revision: number; asOf: string; days: AvailabilityDay[] }
  | { ok: false; reason: string; field: FieldName | 'none'; message: string; status: number; revision: number | null; asOf: string | null; days: AvailabilityDay[] | null; details: Record<string, unknown> }

export type ReadOutcome = { ok: true; read: AvailabilityRead & { revision?: number } } | { ok: false }

export interface Writer {
  read(range: RefreshRange, role: 'private' | 'hitting' | null): Promise<ReadOutcome>
  add(input: AddInput): Promise<WriteOutcome>
  edit(input: EditInput): Promise<WriteOutcome>
  remove(input: RemoveInput): Promise<WriteOutcome>
  block(input: BlockInput): Promise<WriteOutcome>
}

const FIELDS: readonly string[] = ['start', 'end', 'court', 'recurrence', 'until', 'note']

export const STALE_REASONS: readonly string[] = ['stale_revision', 'stale_fragment', 'target_not_active_on_date', 'day_unknown']

export const RESELECT_REASONS: readonly string[] = ['stale_revision', 'stale_fragment']

function body<T extends Common>(input: T) {
  const { role, ...rest } = input
  return { ...rest, ...(role ? { role } : {}) }
}

export function messageFor(reason: string, serverMessage: string, details: Record<string, unknown>): string {
  if (reason === 'below_minimum' && typeof details.minutes === 'number') return CALENDAR_DRAFT_COPY.minimum.replace('{n}', String(details.minutes))
  if (reason === 'start_passed') return CALENDAR_DRAFT_COPY.passed
  return serverMessage
}

type Payload = { data?: { unchanged?: boolean; revision?: number; asOf?: string; days?: AvailabilityDay[] }; error?: { message?: string; code?: string; details?: Record<string, unknown> } }

export function outcomeFrom(status: number, payload: Payload): WriteOutcome {
  const ok = status >= 200 && status < 300
  if (ok && payload.data && Array.isArray(payload.data.days) && typeof payload.data.revision === 'number' && typeof payload.data.asOf === 'string') {
    return { ok: true, unchanged: payload.data.unchanged === true, revision: payload.data.revision, asOf: payload.data.asOf, days: payload.data.days }
  }
  const details = (payload.error?.details ?? {}) as Record<string, unknown>
  const reason = typeof details.reason === 'string' ? details.reason : ok ? 'bad_response' : payload.error?.code ?? 'internal'
  const field = typeof details.field === 'string' && FIELDS.includes(details.field) ? (details.field as FieldName) : 'none'
  return {
    ok: false, reason, field, message: messageFor(reason, payload.error?.message || 'Something went wrong.', details), status,
    revision: typeof details.revision === 'number' ? details.revision : null, asOf: typeof details.asOf === 'string' ? details.asOf : null,
    days: Array.isArray(details.days) ? (details.days as AvailabilityDay[]) : null, details,
  }
}

async function send(name: string, body: unknown): Promise<{ status: number; payload: Payload & { data?: unknown } } | null> {
  try {
    const response = await fetch(apiUrl(`/api/commands/${name}`), {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...activityHeaders(newId()) }, body: JSON.stringify(body),
    })
    return { status: response.status, payload: await response.json().catch(() => ({})) }
  } catch {
    return null
  }
}

async function post(name: 'availability.add' | 'availability.edit' | 'availability.remove' | 'availability.block', input: AddInput | EditInput | RemoveInput | BlockInput): Promise<WriteOutcome> {
  const sent = await send(name, body(input))
  if (!sent) return { ok: false, reason: 'network', field: 'none', message: 'Something went wrong.', status: 0, revision: null, asOf: null, days: null, details: {} }
  return outcomeFrom(sent.status, sent.payload)
}

async function readRange(range: RefreshRange, role: 'private' | 'hitting' | null): Promise<ReadOutcome> {
  const sent = await send('availability.days', { from: range.from, to: range.to, ...(role ? { role } : {}) })
  const data = sent?.payload.data as (AvailabilityRead & { revision?: number }) | undefined
  if (!sent || sent.status < 200 || sent.status >= 300 || !data || !Array.isArray(data.days) || typeof data.asOf !== 'string') return { ok: false }
  return { ok: true, read: data }
}

export const httpWriter: Writer = {
  read: readRange,
  add: (input) => post('availability.add', input),
  edit: (input) => post('availability.edit', input),
  remove: (input) => post('availability.remove', input),
  block: (input) => post('availability.block', input),
}
