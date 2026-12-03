import { z } from 'zod'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { PROGRESS_COPY, SKILLS, type Skill } from '@/lib/format'
import { DEFAULT_TIME_ZONE, formatDateTime } from '@/lib/time'
import { regDaysSql } from '../events/coverage'

export const skillList = z.array(z.enum(SKILLS)).max(SKILLS.length).transform((v) => SKILLS.filter((s) => v.includes(s)))

export const SKILL_ORDER_SQL = `array_position(ARRAY['${SKILLS.join("','")}'], skill)`

export const LIVE_BOOKING_SQL = `('held','invited','requested','confirmed','waitlisted','offered','attended')`

export interface FocusView { skills: Skill[]; text: string | null }
export interface EditableFocus extends FocusView { canEdit: boolean }

export function focusView(skills: Skill[]): FocusView {
  return { skills, text: skills.length ? skills.map((s) => PROGRESS_COPY.skills[s]).join(', ') : null }
}

const sorted = (skills: string[]): Skill[] => SKILLS.filter((s) => skills.includes(s))

const EFFECTIVE_FOCUS_SQL = `SELECT s.id AS "sessionId", COALESCE(CASE WHEN fs.session_id IS NOT NULL THEN ARRAY(SELECT skill FROM session_focus f WHERE f.session_id = s.id)
    ELSE ARRAY(SELECT skill FROM offering_focus f WHERE f.offering_id = s.offering_id) END, '{}') AS skills
  FROM sessions s LEFT JOIN session_focus_set fs ON fs.session_id = s.id WHERE s.id = ANY($1::text[])`

export async function sessionFocus(db: Db, sessionIds: string[]): Promise<Map<string, Skill[]>> {
  if (!sessionIds.length) return new Map()
  const rows = await db.query<{ sessionId: string; skills: string[] }>(EFFECTIVE_FOCUS_SQL, [sessionIds])
  return new Map(rows.map((r) => [r.sessionId, sorted(r.skills)]))
}

export async function offeringFocus(db: Db, offeringId: string): Promise<Skill[]> {
  return sorted((await db.query<{ skill: string }>(`SELECT skill FROM offering_focus WHERE offering_id = $1`, [offeringId])).map((r) => r.skill))
}

export async function bookingTags(db: Db, bookingId: string): Promise<Skill[]> {
  return sorted((await db.query<{ skill: string }>(`SELECT skill FROM booking_skill_tags WHERE booking_id = $1`, [bookingId])).map((r) => r.skill))
}

function refuseHitting(kind: string): void {
  if (kind === 'hitting') throw fail.badRequest('Paid hitting doesn’t have a focus.', { reason: 'hitting_no_focus' })
}

export async function setSessionFocus(db: Db, providerId: string, userId: string, sessionId: string, skills: Skill[]): Promise<FocusView> {
  const session = await maybeOne<{ kind: string }>(db,
    `SELECT o.kind FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1 AND s.provider_id = $2`, [sessionId, providerId])
  if (!session) throw fail.notFound('Session')
  refuseHitting(session.kind)
  await db.query(`INSERT INTO session_focus_set (session_id, set_by_user_id, set_at) VALUES ($1, $2, now())
    ON CONFLICT (session_id) DO UPDATE SET set_by_user_id = EXCLUDED.set_by_user_id, set_at = now()`, [sessionId, userId])
  await db.query(`DELETE FROM session_focus WHERE session_id = $1`, [sessionId])
  if (skills.length) await db.query(`INSERT INTO session_focus (session_id, skill) SELECT $1, unnest($2::text[])`, [sessionId, skills])
  return focusView(skills)
}

export async function setOfferingFocus(db: Db, providerId: string, userId: string, offeringId: string, skills: Skill[]): Promise<{ offeringId: string; skills: Skill[]; updatedLessons: number; text: string }> {
  const offering = await maybeOne<{ kind: string }>(db, `SELECT kind FROM offerings WHERE id = $1 AND provider_id = $2`, [offeringId, providerId])
  if (!offering) throw fail.notFound('Session series')
  refuseHitting(offering.kind)
  const started = (await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.starts_at <= now() AND NOT EXISTS (SELECT 1 FROM session_focus_set fs WHERE fs.session_id = s.id)`, [offeringId])).map((r) => r.id)
  if (started.length) {
    await db.query(`INSERT INTO session_focus_set (session_id, set_by_user_id) SELECT unnest($1::text[]), $2`, [started, userId])
    await db.query(`INSERT INTO session_focus (session_id, skill) SELECT s, f.skill FROM unnest($1::text[]) s CROSS JOIN offering_focus f WHERE f.offering_id = $2`, [started, offeringId])
  }
  await db.query(`DELETE FROM offering_focus WHERE offering_id = $1`, [offeringId])
  if (skills.length) await db.query(`INSERT INTO offering_focus (offering_id, skill) SELECT $1, unnest($2::text[])`, [offeringId, skills])
  const updatedLessons = (await maybeOne<{ n: number }>(db,
    `SELECT count(*)::int AS n FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > now()
       AND NOT EXISTS (SELECT 1 FROM session_focus_set fs WHERE fs.session_id = s.id)`, [offeringId]))!.n
  const text = updatedLessons === 0 ? PROGRESS_COPY.usualFocusSavedNone : updatedLessons === 1 ? PROGRESS_COPY.usualFocusSavedOne : PROGRESS_COPY.usualFocusSaved.replace('{n}', String(updatedLessons))
  return { offeringId, skills, updatedLessons, text }
}

export async function saveDayPlans(db: Db, eventId: string, plans: { date: string; skills: Skill[] }[]): Promise<void> {
  if (!plans.length) return
  const days = await db.query<{ id: string; date: string }>(`SELECT id, date::text AS date FROM event_days WHERE event_id = $1`, [eventId])
  const byDate = new Map(days.map((d) => [d.date, d.id]))
  for (const p of plans) {
    const dayId = byDate.get(p.date)
    if (!dayId) throw fail.badRequest(`${p.date} isn’t one of its days.`, { reason: 'day_invalid' })
    await writeDayPlan(db, dayId, p.skills)
  }
}

export async function writeDayPlan(db: Db, dayId: string, skills: Skill[]): Promise<void> {
  await db.query(`DELETE FROM event_day_focus WHERE event_day_id = $1`, [dayId])
  if (skills.length) await db.query(`INSERT INTO event_day_focus (event_day_id, skill) SELECT $1, unnest($2::text[])`, [dayId, skills])
}

export function refuseMatchPlan(kind: string, plans: unknown[] | undefined): void {
  if (kind === 'match' && plans?.length) throw fail.badRequest('Only camps have a day plan.', { reason: 'match_no_plan' })
}

export async function setBookingTags(db: Db, userId: string, booking: { id: string; offeringId: string; status: string; playerId: string | null }, skills: Skill[]): Promise<EditableFocus> {
  if (booking.playerId) await refuseRemoved(db, booking.playerId)
  const offering = (await maybeOne<{ kind: string }>(db, `SELECT kind FROM offerings WHERE id = $1`, [booking.offeringId]))!
  refuseHitting(offering.kind)
  if (!LIVE_BOOKING_SQL.includes(`'${booking.status}'`)) throw fail.conflict('This booking is closed.', { reason: 'booking_closed' })
  await db.query(`DELETE FROM booking_skill_tags WHERE booking_id = $1 AND NOT (skill = ANY($2::text[]))`, [booking.id, skills])
  if (skills.length) {
    await db.query(`INSERT INTO booking_skill_tags (booking_id, skill, added_by_user_id) SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING`, [booking.id, skills, userId])
  }
  return { ...focusView(skills), canEdit: true }
}

const isRemoved = async (db: Db, playerId: string) => Boolean(await maybeOne(db, `SELECT 1 FROM players WHERE id = $1 AND removed_at IS NOT NULL`, [playerId]))

export async function refuseRemoved(db: Db, playerId: string): Promise<void> {
  if (await isRemoved(db, playerId)) throw fail.notFound('Player')
}

export async function onClientList(db: Db, providerId: string | null | undefined, playerId: string): Promise<boolean> {
  if (!providerId) return false
  return Boolean(await maybeOne(db, `SELECT 1 FROM clients WHERE provider_id = $1 AND player_id = $2 AND status = 'active'`, [providerId, playerId]))
}

const COUNTS_SQL = `WITH lessons AS (
    SELECT DISTINCT b.session_id AS unit, b.id AS booking_id, s.offering_id, fs.session_id IS NOT NULL AS own
    FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
    LEFT JOIN session_focus_set fs ON fs.session_id = s.id
    WHERE b.player_id = $1 AND o.kind <> 'hitting' AND s.status <> 'cancelled'
      AND (b.status = 'attended' OR (b.status = 'confirmed' AND s.ends_at <= now()))
  ), worked AS (
    SELECT l.unit, f.skill FROM lessons l JOIN session_focus f ON f.session_id = l.unit WHERE l.own
    UNION SELECT l.unit, f.skill FROM lessons l JOIN offering_focus f ON f.offering_id = l.offering_id WHERE NOT l.own
    UNION SELECT l.unit, t.skill FROM lessons l JOIN booking_skill_tags t ON t.booking_id = l.booking_id
    UNION SELECT d.id, f.skill FROM event_registrations r JOIN event_options o ON o.id = r.option_id
      JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'o')}) JOIN events e ON e.id = d.event_id JOIN event_day_focus f ON f.event_day_id = d.id
      WHERE r.player_id = $1 AND r.status = 'confirmed' AND e.kind = 'camp' AND d.status = 'scheduled' AND d.ends_at <= now()
        AND NOT EXISTS (SELECT 1 FROM event_attendance a WHERE a.registration_id = r.id AND a.event_day_id = d.id AND a.status = 'absent')
  ) SELECT skill, count(*)::int AS n FROM worked GROUP BY skill`

interface ProgressAxis {
  skill: Skill
  label: string
  tier: number | null
  tierLabel: string
  setBy: { name: string } | null
  setAt: Date | null
  setByText: string | null
  lessons: number
  lessonsText: string
}

export interface Progress {
  title: string
  axes: ProgressAxis[]
  tiers: { tier: number; label: string }[]
  canSetLevel: boolean
}

export async function progressFor(db: Db, playerId: string, canSetLevel: boolean): Promise<Progress> {
  const levels = await db.query<{ skill: Skill; tier: number; name: string; setAt: Date; timezone: string | null }>(
    `SELECT DISTINCT ON (l.skill) l.skill, l.tier, l.set_by_name AS name, l.set_at AS "setAt", pr.timezone
     FROM skill_levels l LEFT JOIN providers pr ON pr.id = l.set_by_provider_id
     WHERE l.player_id = $1 ORDER BY l.skill, l.set_at DESC, l.id DESC`, [playerId])
  const counts = new Map((await db.query<{ skill: Skill; n: number }>(COUNTS_SQL, [playerId])).map((r) => [r.skill, r.n]))
  const bySkill = new Map(levels.map((l) => [l.skill, l]))
  return {
    title: PROGRESS_COPY.title,
    axes: SKILLS.map((skill) => {
      const level = bySkill.get(skill)
      const lessons = counts.get(skill) ?? 0
      return {
        skill, label: PROGRESS_COPY.skills[skill],
        tier: level?.tier ?? null,
        tierLabel: level ? PROGRESS_COPY.tiers[level.tier - 1] : PROGRESS_COPY.noLevel,
        setBy: level ? { name: level.name } : null,
        setAt: level?.setAt ?? null,
        setByText: level ? PROGRESS_COPY.setBy.replace('{name}', level.name).replace('{date}', formatDateTime(level.setAt, level.timezone ?? DEFAULT_TIME_ZONE, { weekday: undefined, hour: undefined, minute: undefined })) : null,
        lessons,
        lessonsText: lessons === 0 ? PROGRESS_COPY.countNone : lessons === 1 ? PROGRESS_COPY.countOne : PROGRESS_COPY.countMany.replace('{n}', String(lessons)),
      }
    }),
    tiers: PROGRESS_COPY.tiers.map((label, i) => ({ tier: i + 1, label })),
    canSetLevel: canSetLevel && !(await isRemoved(db, playerId)),
  }
}

export async function setLevel(db: Db, providerId: string, playerId: string, skill: Skill, tier: number): Promise<Progress> {
  if (!(await onClientList(db, providerId, playerId))) throw fail.notFound('Player')
  await refuseRemoved(db, playerId)
  const current = await maybeOne<{ tier: number }>(db, `SELECT tier FROM skill_levels WHERE player_id = $1 AND skill = $2 ORDER BY set_at DESC, id DESC LIMIT 1`, [playerId, skill])
  if (current?.tier !== tier) {
    const name = (await maybeOne<{ name: string }>(db, `SELECT u.display_name AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [providerId]))!.name
    await db.query(`INSERT INTO skill_levels (id, player_id, skill, tier, set_by_provider_id, set_by_name) VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId('lvl'), playerId, skill, tier, providerId, name])
  }
  return progressFor(db, playerId, true)
}
