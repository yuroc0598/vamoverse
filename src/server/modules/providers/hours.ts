import { z } from 'zod'
import { addDays, zonedParts, zonedToUtc } from '@/lib/time'
import { HOURS_COPY } from '@/lib/format'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { isoDate, optionalText, wallTime } from '../../schemas'
import { providerTimeZone } from './profile'
import { diffHours, type StoredHour } from '../availability/plan'

const hoursBlock = z.object({ weekday: z.number().int().min(0).max(6), startTime: wallTime, endTime: wallTime, courtId: z.string().nullish() })

export const hoursInput = z.object({
  hours: z.array(hoursBlock).max(70),
  gapMinutes: z.union([z.literal(0), z.literal(15), z.literal(30)]).optional(),
})

export interface HoursBlock { weekday: number; startTime: string; endTime: string; courtId: string | null }

export async function getHours(db: Db, providerId: string): Promise<{ timezone: string; gapMinutes: number; hours: HoursBlock[] }> {
  const hours = await db.query<HoursBlock>(
    `SELECT weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId"
     FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time, id`, [providerId])
  const row = (await maybeOne<{ gap: number }>(db, `SELECT gap_minutes AS gap FROM providers WHERE id = $1`, [providerId]))!
  return { timezone: await providerTimeZone(db, providerId), gapMinutes: row.gap, hours }
}

export async function setHours(db: Db, providerId: string, input: z.output<typeof hoursInput>): Promise<ReturnType<typeof getHours>> {
  const blocks = [...input.hours].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
  blocks.forEach((b, i) => {
    if (b.endTime <= b.startTime) throw fail.badRequest(HOURS_COPY.endAfterStart, { reason: 'hours_invalid', field: `hours.${i}.endTime` })
    const prev = blocks[i - 1]
    if (prev && prev.weekday === b.weekday && prev.endTime > b.startTime) throw fail.badRequest(HOURS_COPY.overlap, { reason: 'hours_overlap', field: `hours.${i}.startTime` })
  })
  const courts = [...new Set(blocks.map((b) => b.courtId).filter((c): c is string => Boolean(c)))]
  if (courts.length) {
    const found = await db.query(`SELECT id FROM courts WHERE provider_id = $1 AND id = ANY($2)`, [providerId, courts])
    if (found.length !== courts.length) throw fail.notFound('Court')
  }
  await tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
    const stored = await t.query<StoredHour>(
      `SELECT weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit"
       FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time, id FOR UPDATE`, [providerId])
    const counts = new Map((await t.query<{ weekday: number; startTime: string; n: number }>(
      `SELECT weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", count(*)::int AS n FROM provider_availability_skips WHERE provider_id = $1 GROUP BY 1, 2`, [providerId]))
      .map((r) => [`${r.weekday}:${r.startTime}`, r.n]))
    const diff = diffHours(stored, blocks.map((b) => ({ weekday: b.weekday, startTime: b.startTime, endTime: b.endTime, courtId: b.courtId ?? null })), counts)
    if (diff.blocked) throw fail.conflict(HOURS_COPY.exceptionsAttached, { reason: 'availability_exceptions_attached', rules: diff.refusals })
    for (const r of diff.remove) await t.query(`DELETE FROM provider_hours WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time`, [providerId, r.weekday, r.startTime])
    for (const r of diff.update) {
      await t.query(`UPDATE provider_hours SET end_time = $4, court_id = $5, court_explicit = $6 WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time`,
        [providerId, r.weekday, r.startTime, r.endTime, r.court.courtId, r.court.explicit])
    }
    for (const r of diff.insert) {
      await t.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time, court_id, court_explicit, id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [providerId, r.weekday, r.startTime, r.endTime, r.court.courtId, r.court.explicit, newId('avr')])
    }
    let gapChanged = false
    if (input.gapMinutes !== undefined) {
      const current = (await maybeOne<{ gap: number }>(t, `SELECT gap_minutes AS gap FROM providers WHERE id = $1`, [providerId]))!.gap
      gapChanged = current !== input.gapMinutes
      if (gapChanged) await t.query(`UPDATE providers SET gap_minutes = $2 WHERE id = $1`, [providerId, input.gapMinutes])
    }
    if (gapChanged || diff.remove.length || diff.update.length || diff.insert.length) await t.query(`UPDATE providers SET availability_revision = availability_revision + 1 WHERE id = $1`, [providerId])
  })
  return getHours(db, providerId)
}

export const timeOffInput = z.object({
  date: isoDate,
  startTime: wallTime,
  endTime: wallTime,
  weekly: z.boolean().default(false),
  until: isoDate.nullish(),
  note: optionalText(200).optional(),
})

export interface TimeOff { id: string; startsAt: Date; endsAt: Date; weekly: boolean; until: string | null; note: string | null }

export async function addTimeOff(db: Db, providerId: string, input: z.output<typeof timeOffInput>): Promise<TimeOff> {
  if (input.endTime <= input.startTime) throw fail.badRequest(HOURS_COPY.endAfterStart, { reason: 'time_off_invalid', field: 'endTime' })
  if (input.until && (!input.weekly || input.until < input.date)) throw fail.badRequest(HOURS_COPY.untilAfterStart, { reason: 'time_off_invalid', field: 'until' })
  const zone = await providerTimeZone(db, providerId)
  const id = newId('blk')
  await tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
    await t.query(
      `INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, repeat_until, note) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, providerId, zonedToUtc(input.date, input.startTime, zone), zonedToUtc(input.date, input.endTime, zone), input.weekly ? true : false, input.weekly ? input.until ?? null : null, input.note ?? null])
  })
  return (await listTimeOff(db, providerId)).find((b) => b.id === id)!
}

export async function removeTimeOff(db: Db, providerId: string, id: string): Promise<void> {
  await tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
    const rows = await t.query(`DELETE FROM provider_time_off WHERE id = $1 AND provider_id = $2 RETURNING id`, [id, providerId])
    if (!rows.length) throw fail.notFound('Block')
  })
}

export async function listTimeOff(db: Db, providerId: string): Promise<TimeOff[]> {
  return db.query<TimeOff>(
    `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt", weekly, repeat_until::text AS until, note FROM provider_time_off WHERE provider_id = $1 ORDER BY starts_at`, [providerId])
}

export interface BlockOccurrence { id: string; startsAt: Date; endsAt: Date; note: string | null; weekly: boolean }

export async function blocksBetween(db: Db, providerId: string, from: Date, to: Date, zone: string): Promise<BlockOccurrence[]> {
  const rows = await db.query<TimeOff>(
    `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt", weekly, repeat_until::text AS until, note FROM provider_time_off
     WHERE provider_id = $1 AND starts_at < $3 AND (ends_at > $2 OR weekly)`, [providerId, from, to])
  const out: BlockOccurrence[] = []
  for (const r of rows) {
    if (!r.weekly) {
      out.push({ id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, note: r.note, weekly: false })
      continue
    }
    const first = zonedParts(new Date(r.startsAt), zone)
    const minutes = (new Date(r.endsAt).getTime() - new Date(r.startsAt).getTime()) / 60_000
    const lastDate = zonedParts(to, zone).date
    for (let date = first.date; date <= lastDate && (!r.until || date <= r.until); date = addDays(date, 7)) {
      const startsAt = zonedToUtc(date, first.time, zone)
      const endsAt = new Date(startsAt.getTime() + minutes * 60_000)
      if (endsAt > from && startsAt < to) out.push({ id: r.id, startsAt, endsAt, note: r.note, weekly: true })
    }
  }
  return out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}
