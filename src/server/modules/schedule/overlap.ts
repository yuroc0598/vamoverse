import { formatDateTime, zonedParts } from '@/lib/time'
import { nameList, OVERLAP_COPY } from '@/lib/format'
import { holidayOn } from '@/lib/holidays'
import type { Db } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
const GONE_SQL = `('cancelled','late_cancelled','expired','declined')`
import { cancelSession } from '../bookings/engine'
import { timeRangeText } from '../calendar/coach'

export interface OverlapChoice { allowOverlap?: boolean; allowBookedOverlap?: boolean; removeEmpty?: boolean; ignoreKeptOf?: string; skipEventDays?: boolean; events?: boolean; holidays?: 'skip' | 'keep' | null }

interface Clash { id: string; title: string; startsAt: Date; endsAt: Date; timezone: string; names: string | null; people: boolean; started: boolean }

const PLURAL_DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

function emptyClashText(clashes: Clash[]): string {
  const first = clashes[0]
  const tz = first.timezone
  const day = (c: Clash) => formatDateTime(c.startsAt, tz, { hour: undefined, minute: undefined })
  if (clashes.length === 1) return `You already have an open ${first.title} at ${timeRangeText(first.startsAt, first.endsAt, tz)} on ${day(first)}.`
  const from = formatDateTime(first.startsAt, tz, { weekday: undefined, hour: undefined, minute: undefined })
  const range = timeRangeText(first.startsAt, first.endsAt, tz)
  const weekday = zonedParts(new Date(first.startsAt), tz).weekday
  const same = clashes.every((c) => timeRangeText(c.startsAt, c.endsAt, tz) === range && zonedParts(new Date(c.startsAt), tz).weekday === weekday)
  return same
    ? `You already have ${clashes.length} open times at ${range} on ${PLURAL_DAYS[weekday]} (from ${from}).`
    : `You already have ${clashes.length} open times at those hours (from ${from}).`
}

interface EventClash { sessionId: string; startsAt: Date; title: string; dayStarts: Date; dayEnds: Date; timezone: string; booked: boolean }

async function eventDays(t: Db, providerId: string, sessionIds: string[], choice: OverlapChoice): Promise<string[]> {
  const rows = await t.query<EventClash>(
    `SELECT n.id AS "sessionId", n.starts_at AS "startsAt", e.title, d.starts_at AS "dayStarts", d.ends_at AS "dayEnds", oo.timezone,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = n.id AND b.status NOT IN ${GONE_SQL}) AS booked
     FROM sessions n JOIN offerings oo ON oo.id = n.offering_id
     JOIN event_days d ON d.starts_at < n.ends_at AND d.ends_at > n.starts_at AND d.status = 'scheduled'
     JOIN events e ON e.id = d.event_id AND e.status = 'published'
     WHERE n.provider_id = $1 AND n.id = ANY($2) AND n.status = 'scheduled'
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers hp ON hp.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND hp.id = $1)
     ORDER BY n.starts_at, d.starts_at, n.id, d.id`, [providerId, sessionIds])
  if (!rows.length) return []
  const ids = [...new Set(rows.map((r) => r.sessionId))]
  const canSkip = !rows.some((r) => r.booked)
  if (choice.skipEventDays && canSkip) {
    for (const id of ids) {
      const r = rows.find((x) => x.sessionId === id)!
      await t.query(
        `INSERT INTO series_skips (offering_id, date, reason, detail)
         SELECT s.offering_id, (s.starts_at AT TIME ZONE $2)::date, 'event', $3 FROM sessions s WHERE s.id = $1
         ON CONFLICT (offering_id, date) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail`, [id, r.timezone, r.title])
    }
    await t.query(`DELETE FROM sessions s WHERE s.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)`, [ids])
    return ids
  }
  const tz = rows[0].timezone
  const short = (at: Date) => formatDateTime(at, tz, { weekday: undefined, hour: undefined, minute: undefined })
  const events = nameList([...new Set(rows.map((r) => r.title))])
  const first = rows[0]
  const message = ids.length === 1
    ? OVERLAP_COPY.eventOne.replace('{event}', events).replace('{date}', formatDateTime(first.dayStarts, tz, { hour: undefined, minute: undefined })).replace('{range}', timeRangeText(first.dayStarts, first.dayEnds, tz))
    : OVERLAP_COPY.eventMany.replace('{event}', events).replace('{dates}', nameList(ids.map((id) => short(rows.find((r) => r.sessionId === id)!.startsAt))))
  const skip = ids.length === 1 ? OVERLAP_COPY.skipOne.replace('{date}', short(first.startsAt)) : OVERLAP_COPY.skipMany.replace('{n}', String(ids.length))
  throw fail.conflict(message, { reason: 'overlap_event', sessionIds: ids, choices: canSkip ? { skip, cancel: OVERLAP_COPY.pickAnotherButton } : { cancel: OVERLAP_COPY.pickAnotherButton } })
}

export async function checkOverlaps(t: Db, providerId: string, sessionIds: string[], choice: OverlapChoice): Promise<string[]> {
  if (!sessionIds.length) return []
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
  const skipped = choice.events ? await eventDays(t, providerId, sessionIds, choice) : []
  sessionIds = sessionIds.filter((id) => !skipped.includes(id))
  if (!sessionIds.length) return skipped
  const locked = await t.query<{ id: string }>(
    `SELECT o.id FROM sessions n JOIN sessions o ON o.provider_id = n.provider_id AND o.id <> ALL($2) AND o.status = 'scheduled'
       AND o.starts_at < n.ends_at AND o.ends_at > n.starts_at AND ($3::text IS NULL OR NOT (o.offering_id = $3 AND o.detached))
     WHERE n.provider_id = $1 AND n.id = ANY($2) ORDER BY o.id FOR UPDATE OF o`, [providerId, sessionIds, choice.ignoreKeptOf ?? null])
  const ids = [...new Set(locked.map((r) => r.id))]
  if (!ids.length) return skipped
  const clashes = await t.query<Clash>(
    `SELECT o.id, oo.title, o.starts_at AS "startsAt", o.ends_at AS "endsAt", oo.timezone,
       (SELECT string_agg(b.player_name, ', ' ORDER BY b.created_at, b.id) FROM bookings b WHERE b.session_id = o.id AND b.status IN ('held','invited','confirmed','offered','attended','no_show')) AS names,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = o.id AND b.status NOT IN ${GONE_SQL}) AS people,
       o.starts_at <= $2 AS started
     FROM sessions o JOIN offerings oo ON oo.id = o.offering_id WHERE o.id = ANY($1) ORDER BY o.starts_at, o.id`, [ids, businessNow()])
  const when = (c: Clash) => `${timeRangeText(c.startsAt, c.endsAt, c.timezone)} on ${formatDateTime(c.startsAt, c.timezone, { hour: undefined, minute: undefined })}`
  const booked = clashes.find((c) => c.names) ?? clashes.find((c) => c.people)
  const clashOf = (c: Clash) => ({ title: c.title, startsAt: c.startsAt, endsAt: c.endsAt, timezone: c.timezone })
  // allowBookedOverlap is set from the coach's explicit "Move anyway" by the
  // single-session move/update path and the series move path; series
  // create/update keeps refusing booked clashes per the pass-two pin.
  if (booked && !choice.allowBookedOverlap) throw fail.conflict(`You already have ${booked.title}${booked.names ? ` with ${booked.names}` : ''} at ${when(booked)}. ${OVERLAP_COPY.pickAnother}`, { reason: 'overlap_booked', sessionId: booked.id, clash: clashOf(booked) })
  const removable = clashes.filter((c) => !c.started)
  if (!choice.allowOverlap) {
    const choices = { remove: removable.length > 1 ? OVERLAP_COPY.removeThem : OVERLAP_COPY.removeIt, keep: OVERLAP_COPY.keepBoth, cancel: OVERLAP_COPY.cancel }
    throw fail.conflict(emptyClashText(clashes), { reason: 'overlap_empty', emptySessionIds: removable.map((c) => c.id), clash: clashes.length ? clashOf(clashes[0]) : null, choices: removable.length ? choices : { keep: choices.keep, cancel: choices.cancel } })
  }
  if (choice.removeEmpty) for (const c of removable) await cancelSession(t, providerId, c.id, null)
  return skipped
}

export async function checkHolidays(t: Db, sessionIds: string[], choice: OverlapChoice): Promise<string[]> {
  if (!sessionIds.length || choice.holidays === 'keep') return []
  const rows = await t.query<{ id: string; offeringId: string; startsAt: Date; timezone: string; booked: boolean }>(
    `SELECT s.id, s.offering_id AS "offeringId", s.starts_at AS "startsAt", o.timezone,
       EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) AS booked
     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1) AND s.status = 'scheduled' ORDER BY s.starts_at, s.id`, [sessionIds])
  const hits = rows.flatMap((r) => {
    const date = zonedParts(new Date(r.startsAt), r.timezone).date
    const name = holidayOn(date)
    return name && !r.booked ? [{ ...r, date, name }] : []
  })
  if (!hits.length) return []
  if (choice.holidays === 'skip') {
    for (const h of hits) {
      await t.query(`INSERT INTO series_skips (offering_id, date, reason, detail) VALUES ($1, $2, 'holiday', $3)
        ON CONFLICT (offering_id, date) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail`, [h.offeringId, h.date, h.name])
    }
    await t.query(`DELETE FROM sessions s WHERE s.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)`, [hits.map((h) => h.id)])
    return hits.map((h) => h.id)
  }
  const days = [...new Map(hits.map((h) => [h.date, h])).values()]
  const list = nameList(days.map((h) => `${formatDateTime(h.startsAt, h.timezone, { hour: undefined, minute: undefined })} (${h.name})`))
  throw fail.conflict(OVERLAP_COPY.holidays.replace('{list}', list).replace('{them}', days.length === 1 ? 'it' : 'them'), {
    reason: 'holidays', dates: days.map((h) => h.date),
    choices: { skip: days.length === 1 ? OVERLAP_COPY.skipHolidayOne : OVERLAP_COPY.skipHolidays, keep: days.length === 1 ? OVERLAP_COPY.keepHolidayOne : OVERLAP_COPY.keepHolidays },
  })
}
