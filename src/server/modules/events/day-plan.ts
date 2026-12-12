import { SKILLS } from '@/lib/format'
import { fail } from '../../errors'
import { type Db } from '../../db'
import { postGroupCampDayPlan } from '../messaging/group-events'
import { type EventRow } from './events'

export interface DayPlanInput {
  eventId: string
  dayId: string
  skills: string[]
  note?: string | null
}

export interface DayPlanResult {
  dayId: string
  plan: string
  planSkills: string[]
  planNote: string | null
}

const skillSet = new Set<string>(SKILLS as readonly string[])

export function composeDayPlan(skills: string[], note?: string | null): string {
  return `${skills.join(', ')}${note?.trim() ? `. ${note.trim()}` : ''}`
}

export async function postCampDayPlan(t: Db, event: EventRow, input: DayPlanInput): Promise<DayPlanResult> {
  if (event.kind !== 'camp') throw fail.badRequest('Day plans are for camps.', { reason: 'not_camp' })
  const bad = input.skills.filter((s) => !skillSet.has(s))
  if (!input.skills.length || bad.length) throw fail.badRequest('Pick at least one skill from the list.', { reason: 'bad_skills' })
  if (input.note != null && input.note.length > 120) throw fail.badRequest('Keep the note under 120 characters.', { reason: 'note_too_long' })
  const text = composeDayPlan(input.skills, input.note)
  if (text.length > 160) throw fail.badRequest('Keep the plan under 160 characters.', { reason: 'plan_too_long' })
  const [day] = await t.query<{ id: string; startsAt: Date; status: string }>(
    `SELECT id, starts_at AS "startsAt", status FROM event_days WHERE id = $1 AND event_id = $2`, [input.dayId, event.id])
  if (!day) throw fail.notFound('Day')
  if (day.status !== 'scheduled') throw fail.conflict('That day is cancelled.', { reason: 'day_cancelled' })
  await t.query(`UPDATE event_days SET plan = $2, plan_skills = $3, plan_note = $4 WHERE id = $1`,
    [day.id, text, input.skills, input.note?.trim() ? input.note.trim() : null])
  await postGroupCampDayPlan(t,
    { id: event.id, kind: event.kind, title: event.title, timezone: event.timezone, creatorName: event.creatorName },
    { id: day.id, startsAt: day.startsAt }, text)
  return { dayId: day.id, plan: text, planSkills: input.skills, planNote: input.note?.trim() || null }
}

export async function dayPlanState(t: Db, dayId: string): Promise<DayPlanResult | null> {
  const [day] = await t.query<{ id: string; plan: string | null; planSkills: string[]; planNote: string | null }>(
    `SELECT id, plan, plan_skills AS "planSkills", plan_note AS "planNote" FROM event_days WHERE id = $1`, [dayId])
  if (!day || !day.plan) return null
  return { dayId: day.id, plan: day.plan, planSkills: day.planSkills, planNote: day.planNote }
}
