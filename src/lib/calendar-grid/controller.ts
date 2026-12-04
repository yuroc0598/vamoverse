import type { AvailabilityDay, AvailabilityRead } from '@/server/modules/availability/derive'
import { RESELECT_REASONS, STALE_REASONS, type AddInput, type EditInput, type RemoveInput, type WriteOutcome } from './availability-client'
import { CALENDAR_DRAFT_COPY } from './copy'
import { checkDraft, courtChoice, type Draft, type FieldIssue } from './form'
import type { DayFrame } from './frame'

export type LiveRead = AvailabilityRead & { revision?: number }

export type Mode = 'make' | 'edit' | 'view' | 'remove' | null

export type Plan =
  | { kind: 'blocked'; issue: FieldIssue | null }
  | { kind: 'add'; input: AddInput; startsAt: string }
  | { kind: 'edit'; input: EditInput; startsAt: string }

export function planWrite(input: {
  draft: Draft
  frame: DayFrame
  nowMs: number
  minimumMinutes: number | null
  courtResolved: boolean
  revision: number | undefined
  role: AvailabilityRead['role']
}): Plan {
  const checked = checkDraft(input.draft, { frame: input.frame, nowMs: input.nowMs, minimumMinutes: input.minimumMinutes, courtResolved: input.courtResolved })
  if (!checked.ok) return { kind: 'blocked', issue: checked.issue }
  if (input.revision === undefined) return { kind: 'blocked', issue: null }
  const common = { revision: input.revision, role: input.role }
  const { draft } = input
  if (draft.mode === 'make') {
    return { kind: 'add', startsAt: checked.startsAt, input: { ...common, date: draft.date, startsAt: checked.startsAt, endsAt: checked.endsAt, recurrence: draft.recurrence, court: courtChoice(draft) } }
  }
  if (!draft.target) return { kind: 'blocked', issue: null }
  const scope = draft.recurrence === 'weekly' && draft.target.ruleRecurrence === 'weekly' ? 'every_week' : 'once'
  return {
    kind: 'edit', startsAt: checked.startsAt,
    input: { ...common, occurrenceRef: draft.target.occurrenceKey, scope, visible: draft.target.visible, next: { startsAt: checked.startsAt, endsAt: checked.endsAt }, court: courtChoice(draft) },
  }
}

export function planRemove(input: {
  target: { occurrenceKey: string; startsAt: string; endsAt: string } | null
  scope: 'once' | 'every_week'
  revision: number | undefined
  role: AvailabilityRead['role']
}): RemoveInput | null {
  if (!input.target || input.revision === undefined) return null
  return { revision: input.revision, role: input.role, occurrenceRef: input.target.occurrenceKey, scope: input.scope, visible: { startsAt: input.target.startsAt, endsAt: input.target.endsAt } }
}

export function applyDays(read: LiveRead, outcome: { days: AvailabilityDay[] | null; revision: number | null; asOf: string | null }): LiveRead {
  if (!outcome.days) return read
  const fresh = outcome.days
  return { ...read, revision: outcome.revision ?? read.revision, asOf: outcome.asOf ?? read.asOf, days: read.days.map((d) => fresh.find((x) => x.date === d.date) ?? d) }
}

export interface Settle {
  read: LiveRead
  mode: Mode
  draft: Draft | null
  issue: FieldIssue | null
  banner: string | null
  held: Draft | null
  selection: 'dismiss' | 'hold' | 'keep'
  toast: string | null
  refocusStartsAt: string | null
  clearTarget: boolean
}

export function settleWrite(input: {
  outcome: WriteOutcome
  kind: 'add' | 'edit' | 'remove'
  draft: Draft | null
  mode: Mode
  read: LiveRead
  savedStartsAt: string | null
}): Settle {
  const { outcome, kind, draft } = input
  const read = applyDays(input.read, outcome)
  if (outcome.ok) {
    return { read, mode: null, draft: null, issue: null, banner: null, held: null, selection: 'dismiss', toast: kind === 'remove' ? CALENDAR_DRAFT_COPY.removed : CALENDAR_DRAFT_COPY.saved, refocusStartsAt: kind === 'remove' ? null : input.savedStartsAt, clearTarget: true }
  }
  if (STALE_REASONS.includes(outcome.reason)) {
    if (kind === 'add') return { read, mode: input.mode, draft, issue: null, banner: outcome.message, held: null, selection: 'keep', toast: null, refocusStartsAt: null, clearTarget: false }
    return { read, mode: null, draft: null, issue: null, banner: RESELECT_REASONS.includes(outcome.reason) ? CALENDAR_DRAFT_COPY.staleReselect : outcome.message, held: kind === 'edit' ? draft : null, selection: 'hold', toast: null, refocusStartsAt: null, clearTarget: true }
  }
  if (kind === 'remove') return { read, mode: null, draft: null, issue: null, banner: outcome.message, held: null, selection: 'hold', toast: null, refocusStartsAt: null, clearTarget: true }
  return { read, mode: input.mode, draft, issue: { field: outcome.field, text: outcome.message }, banner: null, held: null, selection: 'keep', toast: null, refocusStartsAt: null, clearTarget: false }
}

export function seedFromHeld(next: Draft, held: Draft | null): Draft {
  if (!held) return next
  return {
    ...next, startWall: held.startWall, endWall: held.endWall, startPass: held.startPass, endPass: held.endPass,
    courtId: held.courtTouched ? held.courtId : next.courtId, courtTouched: held.courtTouched,
    recurrence: next.target?.ruleRecurrence === 'once' ? 'once' : held.recurrence,
  }
}
