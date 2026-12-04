import { addDays, formatDateTime, zonedParts } from '@/lib/time'
import { CALENDAR_DRAFT_COPY } from './copy'
import { gmtOffsetLabel, type DayFrame } from './frame'

export type FieldName = 'start' | 'end' | 'court' | 'recurrence' | 'until' | 'note'

export interface FieldIssue {
  field: FieldName | 'none'
  text: string
}

export interface EditTarget {
  occurrenceKey: string
  visible: { startsAt: string; endsAt: string }
  ruleRecurrence: 'weekly' | 'once'
  courtIntent: 'default' | 'explicit'
}

export interface Draft {
  mode: 'make' | 'edit'
  date: string
  startWall: string
  endWall: string
  startPass: 1 | 2 | null
  endPass: 1 | 2 | null
  courtId: string | null
  courtTouched: boolean
  recurrence: 'once' | 'weekly'
  target: EditTarget | null
}

export function wallAt(frame: DayFrame, atMin: number): string {
  return zonedParts(new Date(frame.startMs + atMin * 60_000), frame.timeZone).time
}

export function candidates(frame: DayFrame, wall: string): number[] {
  if (!frame.supported || !/^([01]\d|2[0-3]):[0-5]\d$/.test(wall)) return []
  const out: number[] = []
  for (let m = 0; m < frame.lengthMin; m += 1) if (wallAt(frame, m) === wall) out.push(m)
  return out
}

export type Resolved = { ok: true; min: number; options: number[] } | { ok: false; reason: 'invalid' | 'gap' | 'choose' }

export function resolveWall(frame: DayFrame, wall: string, pass: 1 | 2 | null): Resolved {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(wall)) return { ok: false, reason: 'invalid' }
  const options = candidates(frame, wall)
  if (options.length === 0) return { ok: false, reason: 'gap' }
  if (options.length === 1) return { ok: true, min: options[0], options }
  if (pass === null) return { ok: false, reason: 'choose' }
  return { ok: true, min: options[Math.min(options.length, pass) - 1], options }
}

export function offsetChoices(frame: DayFrame, wall: string): { pass: 1 | 2; label: string }[] {
  const options = candidates(frame, wall)
  if (options.length < 2) return []
  return options.slice(0, 2).map((m, i) => {
    const ms = frame.startMs + m * 60_000
    const seconds = (zonedParts(new Date(ms), frame.timeZone).utcMsOfWallClock - Math.floor(ms / 1000) * 1000) / 1000
    return { pass: (i + 1) as 1 | 2, label: gmtOffsetLabel(seconds) }
  })
}

export const instantOf = (frame: DayFrame, atMin: number): string => new Date(frame.startMs + atMin * 60_000).toISOString()

export function passAtMin(frame: DayFrame, atMin: number): 1 | 2 | null {
  const wall = wallAt(frame, atMin)
  const options = candidates(frame, wall)
  if (options.length < 2) return null
  return options[0] === atMin ? 1 : 2
}

export function draftForSlot(frame: DayFrame, slotStartMin: number, minutes: number | null): Draft {
  const endMin = Math.min(slotStartMin + (minutes ?? 60), 23 * 60)
  return {
    mode: 'make', date: frame.date, startWall: wallAt(frame, slotStartMin), endWall: wallAt(frame, Math.max(0, Math.min(frame.lengthMin - 1, endMin))),
    startPass: passAtMin(frame, slotStartMin), endPass: passAtMin(frame, Math.max(0, Math.min(frame.lengthMin - 1, endMin))),
    courtId: null, courtTouched: false, recurrence: 'once', target: null,
  }
}

export function draftForFragment(frame: DayFrame, fragment: { startMin: number; endMin: number; startsAt: string; endsAt: string; occurrenceKey: string; recurrence: 'weekly' | 'once'; court: { intent: 'default' | 'explicit'; id: string | null } }): Draft {
  const endAt = Math.max(0, Math.min(frame.lengthMin - 1, fragment.endMin))
  return {
    mode: 'edit', date: frame.date, startWall: wallAt(frame, fragment.startMin), endWall: wallAt(frame, endAt),
    startPass: passAtMin(frame, fragment.startMin), endPass: passAtMin(frame, endAt),
    courtId: fragment.court.id, courtTouched: false, recurrence: fragment.recurrence, target: { occurrenceKey: fragment.occurrenceKey, visible: { startsAt: fragment.startsAt, endsAt: fragment.endsAt }, ruleRecurrence: fragment.recurrence, courtIntent: fragment.court.intent },
  }
}

export interface CheckContext {
  frame: DayFrame
  nowMs: number
  minimumMinutes: number | null
  courtResolved: boolean
}

export type Checked = { ok: true; startMin: number; endMin: number; startsAt: string; endsAt: string } | { ok: false; issue: FieldIssue | null }

export function checkDraft(draft: Draft, ctx: CheckContext): Checked {
  const start = resolveWall(ctx.frame, draft.startWall, draft.startPass)
  const end = resolveWall(ctx.frame, draft.endWall, draft.endPass)
  if (!start.ok || !end.ok) return { ok: false, issue: null }
  const minutes = ctx.minimumMinutes ?? 0
  if (!(end.min > start.min) || end.min - start.min < minutes) return { ok: false, issue: { field: 'end', text: CALENDAR_DRAFT_COPY.minimum.replace('{n}', String(minutes)) } }
  if (ctx.frame.startMs + start.min * 60_000 <= ctx.nowMs) return { ok: false, issue: { field: 'start', text: CALENDAR_DRAFT_COPY.passed } }
  if (!ctx.courtResolved) return { ok: false, issue: null }
  return { ok: true, startMin: start.min, endMin: end.min, startsAt: instantOf(ctx.frame, start.min), endsAt: instantOf(ctx.frame, end.min) }
}

export type CourtChoice = { mode: 'default' } | { mode: 'explicit'; courtId: string }

export function courtChoice(draft: Draft): CourtChoice {
  if (draft.mode === 'edit' && !draft.courtTouched) return draft.target?.courtIntent === 'explicit' && draft.courtId ? { mode: 'explicit', courtId: draft.courtId } : { mode: 'default' }
  return draft.courtTouched && draft.courtId ? { mode: 'explicit', courtId: draft.courtId } : { mode: 'default' }
}

export function resolvedCourtId(draft: Draft, courts: { id: string; name: string }[], current: { state: string; id: string | null } | null): string | null {
  if (draft.courtTouched) return courts.some((c) => c.id === draft.courtId) ? draft.courtId : null
  if (draft.mode === 'edit' && current) return current.state === 'resolved' ? current.id : null
  return courts[0]?.id ?? null
}

export const isSecondFoldWall = (frame: DayFrame, wall: string): boolean => candidates(frame, wall).length > 1

export interface BlockDraft {
  date: string
  startWall: string
  endWall: string
  startPass: 1 | 2 | null
  endPass: 1 | 2 | null
  recurrence: 'once' | 'weekly'
  until: string
  note: string
}

export const BLOCK_NOTE_MAX = 200

export function draftForBlock(frame: DayFrame, slotStartMin: number): BlockDraft {
  const endMin = Math.min(slotStartMin + 60, 23 * 60)
  const last = (m: number) => Math.max(0, Math.min(frame.lengthMin - 1, m))
  return {
    date: frame.date, startWall: wallAt(frame, last(slotStartMin)), endWall: wallAt(frame, last(endMin)),
    startPass: passAtMin(frame, last(slotStartMin)), endPass: passAtMin(frame, last(endMin)), recurrence: 'once', until: '', note: '',
  }
}

export const earliestUntil = (date: string): string => addDays(date, 7)

export type CheckedBlock =
  | { ok: true; startMin: number; endMin: number; startsAt: string; endsAt: string; until: string | null; note: string | null }
  | { ok: false; issue: FieldIssue | null }

export function checkBlock(draft: BlockDraft, ctx: { frame: DayFrame; nowMs: number }): CheckedBlock {
  const start = resolveWall(ctx.frame, draft.startWall, draft.startPass)
  const end = resolveWall(ctx.frame, draft.endWall, draft.endPass)
  if (!start.ok || !end.ok) return { ok: false, issue: null }
  if (!(end.min > start.min)) return { ok: false, issue: { field: 'end', text: CALENDAR_DRAFT_COPY.endAfterStart } }
  const until = draft.recurrence === 'weekly' && draft.until ? draft.until : null
  if (until && until < earliestUntil(draft.date)) return { ok: false, issue: { field: 'until', text: CALENDAR_DRAFT_COPY.untilEarly } }
  if (ctx.frame.startMs + start.min * 60_000 <= ctx.nowMs) return { ok: false, issue: { field: 'start', text: CALENDAR_DRAFT_COPY.passed } }
  const note = draft.note.trim()
  return { ok: true, startMin: start.min, endMin: end.min, startsAt: instantOf(ctx.frame, start.min), endsAt: instantOf(ctx.frame, end.min), until, note: note ? note.slice(0, BLOCK_NOTE_MAX) : null }
}

const noonUtc = (date: string): string => `${date}T12:00:00Z`

export function repeatSummary(date: string, until: string): string {
  const weekday = formatDateTime(noonUtc(date), 'UTC', { month: undefined, day: undefined, hour: undefined, minute: undefined, weekday: 'long' })
  if (!until) return CALENDAR_DRAFT_COPY.repeatNoEnd.replace('{weekday}', weekday)
  return CALENDAR_DRAFT_COPY.repeatUntil.replace('{weekday}', weekday).replace('{date}', formatDateTime(noonUtc(until), 'UTC', { hour: undefined, minute: undefined }))
}

export const blockedMessage = (draft: Pick<BlockDraft, 'date' | 'until' | 'recurrence'>): string =>
  draft.recurrence === 'weekly' ? `${repeatSummary(draft.date, draft.until)} ${CALENDAR_DRAFT_COPY.skips}` : CALENDAR_DRAFT_COPY.blockedOnce
