import { CANCEL_REASON_COPY } from '@/lib/format'
import type { CancelReasonKey } from '@/api/types.gen'

export const CANCEL_REASON_VALUES = ['court', 'weather', 'sick', 'injury', 'work', 'other'] as const

export type CancelReasonValue = (typeof CANCEL_REASON_VALUES)[number]

const REASON_KEY_OF: Record<CancelReasonValue, CancelReasonKey> = {
  court: 'court_availability',
  weather: 'weather',
  sick: 'sick',
  injury: 'injury',
  work: 'work_school',
  other: 'other',
}

export function cancelReasonKeyOf(value: CancelReasonValue): CancelReasonKey {
  return REASON_KEY_OF[value]
}

export function cancelReasonLabel(value: CancelReasonValue): string {
  return CANCEL_REASON_COPY.options[value]
}

export function formatCancelReason(value: CancelReasonValue, note: string): string {
  const clean = note.trim()
  return clean ? `${cancelReasonLabel(value)} — ${clean}` : cancelReasonLabel(value)
}

export function cancelReasonError(value: string, note: string, maxLength = 300): string | null {
  if (!(CANCEL_REASON_VALUES as readonly string[]).includes(value)) return CANCEL_REASON_COPY.required
  if (formatCancelReason(value as CancelReasonValue, note).length > maxLength) return CANCEL_REASON_COPY.tooLong
  return null
}

const VALUE_OF_KEY = Object.fromEntries(Object.entries(REASON_KEY_OF).map(([value, key]) => [key, value])) as Record<string, CancelReasonValue>

export function formatCancelReasonKey(key: string, note: string | null): string {
  const value = VALUE_OF_KEY[key]
  const label = value ? cancelReasonLabel(value) : CANCEL_REASON_COPY.options.other
  const clean = (note ?? '').trim()
  return clean ? `${label} — ${clean}` : label
}
