import { addAvailability, blockTime, editAvailability, listAvailability, removeAvailability } from '@/api/sdk.gen'
import type { AvailabilityAdd, AvailabilityBlock, AvailabilityDay, AvailabilityEditBody, AvailabilityRead, AvailabilityRemoveBody, AvailabilityWrite } from '@/api/types.gen'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { CALENDAR_DRAFT_COPY } from './copy'
import type { FieldName } from './form'

export interface RefreshRange {
  from: string
  to: string
}

type Role = 'private' | 'hitting' | null

export type AddInput = Omit<AvailabilityAdd, 'role'> & { role: Role }
export type EditInput = Omit<AvailabilityEditBody, 'role'> & { role: Role; occurrenceRef: string }
export type BlockInput = Omit<AvailabilityBlock, 'role'> & { role: Role }
export type RemoveInput = Omit<AvailabilityRemoveBody, 'role'> & { role: Role; occurrenceRef: string }

interface Refused {
  ok: false
  reason: string
  field: FieldName | 'none'
  message: string
  status: number
  revision: number | null
  asOf: Date | null
  days: AvailabilityDay[] | null
  details: Record<string, unknown>
}

export type WriteOutcome = ({ ok: true } & AvailabilityWrite) | Refused

export type ReadOutcome = { ok: true; read: AvailabilityRead } | { ok: false }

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

export function messageFor(reason: string, serverMessage: string, details: Record<string, unknown>): string {
  if (reason === 'below_minimum' && typeof details.minutes === 'number') return CALENDAR_DRAFT_COPY.minimum.replace('{n}', String(details.minutes))
  if (reason === 'start_passed') return CALENDAR_DRAFT_COPY.passed
  return serverMessage
}

export function outcomeOf(error: unknown): Refused {
  const refused = error instanceof ApiError && error.status ? error : null
  const details = (refused?.details ?? {}) as Record<string, unknown>
  const reason = refused ? refused.reason ?? refused.code : 'network'
  return {
    ok: false, reason, status: refused?.status ?? 0, details,
    field: typeof details.field === 'string' && FIELDS.includes(details.field) ? (details.field as FieldName) : 'none',
    message: messageFor(reason, refused?.message || 'Something went wrong.', details),
    revision: typeof details.revision === 'number' ? details.revision : null,
    asOf: typeof details.asOf === 'string' ? new Date(details.asOf) : null,
    days: Array.isArray(details.days) ? (details.days as AvailabilityDay[]) : null,
  }
}

async function post(write: Promise<AvailabilityWrite>): Promise<WriteOutcome> {
  try {
    return { ok: true, ...(await write) }
  } catch (error) {
    return outcomeOf(error)
  }
}

function told<T extends { role: Role; occurrenceRef?: string }>({ role, occurrenceRef = '', ...rest }: T) {
  return { path: { occurrenceRef }, body: { ...rest, ...(role ? { role } : {}) } }
}

export const httpWriter: Writer = {
  read: async ({ from, to }, role) => {
    try {
      return { ok: true, read: await send(listAvailability, { query: { from, to, ...(role ? { role } : {}) } }) }
    } catch {
      return { ok: false }
    }
  },
  add: (input) => post(send(addAvailability, { body: told(input).body })),
  edit: (input) => post(send(editAvailability, told(input))),
  remove: (input) => post(send(removeAvailability, told(input))),
  block: (input) => post(send(blockTime, { body: told(input).body })),
}
