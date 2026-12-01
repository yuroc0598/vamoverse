import { enqueue } from '../notifications/outbox'
import { postBookingCard } from '../messaging/cards'
import { bookingPath } from '../bookings/links'
import { nameList, OFFERING_NOUNS, STOP_SERIES_COPY } from '@/lib/format'
import { tx, type Db } from '../../db'
import { OPEN_SQL } from '../bookings/status'
import { cancelSession, noEffects, addEffects, type Effects } from '../bookings/engine'
import { requireOwnOffering, type Offering } from './offerings'
import { daysText, familiesOf, moneyBackLine, notifyFamilies } from './series-notice'
import { moneyLines, MONEY_ROW_SQL, type PayerRow } from '../bookings/confirm-texts'
import { datesList, formatDateTime } from '@/lib/time'

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text)

const plural = (offering: Pick<Offering, 'kind'>, count: number) => `${OFFERING_NOUNS[offering.kind]}${count === 1 ? '' : 's'}`

async function bookedSessions(db: Db, offeringId: string, confirmedOnly = false): Promise<string[]> {
  return (await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > now()
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${OPEN_SQL} AND ($2::boolean IS FALSE OR b.status <> 'invited')) ORDER BY s.starts_at`, [offeringId, confirmedOnly])).map((r) => r.id)
}

async function bookers(db: Db, sessionIds: string[]): Promise<string[]> {
  if (!sessionIds.length) return []
  return (await db.query<{ name: string }>(
    `SELECT u.display_name AS name FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.session_id = ANY($1) AND b.status IN ${OPEN_SQL} GROUP BY u.id, u.display_name ORDER BY min(s.starts_at), u.display_name`, [sessionIds])).map((r) => r.name)
}

const whoText = (names: string[]) => (names.length > 2 ? fill(STOP_SERIES_COPY.families, { count: names.length }) : nameList(names))

async function seriesName(db: Db, offering: Offering, sessionIds: string[]): Promise<string | null> {
  if (offering.visibility !== 'invite' || !sessionIds.length) return null
  const students = (await db.query<{ name: string }>(
    `SELECT b.player_name AS name FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.session_id = ANY($1) AND b.status IN ${OPEN_SQL}
     GROUP BY b.player_name ORDER BY min(s.starts_at), b.player_name`, [sessionIds])).map((r) => r.name.trim().split(/\s+/)[0] || r.name)
  if (!students.length || students.length > 2) return null
  const days = offering.repeatWeekdays?.length ? `${daysText(offering.repeatWeekdays, false)} ` : ''
  return `${nameList(students)}’s ${days}${plural(offering, offering.repeatWeekdays?.length ? 2 : 1)}`
}

async function cancelLeftovers(t: Db, offeringId: string): Promise<void> {
  await t.query(
    `UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now()
     WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > now()
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id AND b.status IN ${OPEN_SQL})`, [offeringId])
}

type StopRow = PayerRow & { startsAt: Date; timezone: string; status: string; sessionId: string; bookingId: string }

async function bookedRows(db: Db, sessionIds: string[]): Promise<StopRow[]> {
  if (!sessionIds.length) return []
  return db.query<StopRow>(
    `SELECT ${MONEY_ROW_SQL}, b.status, b.id AS "bookingId", s.id AS "sessionId", s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE b.session_id = ANY($1) AND b.status IN ${OPEN_SQL} ORDER BY s.starts_at, b.created_at`, [sessionIds])
}

const inviteeName = (rows: { playerName: string; payerName: string }[]) => { const names = [...new Set(rows.map((r) => { const n = r.payerName || r.playerName; return n.trim().split(/\s+/)[0] || n }))]; return names.length > 2 ? fill(STOP_SERIES_COPY.families, { count: names.length }) : nameList(names) }

const shortDay = (at: Date, tz: string) => formatDateTime(at, tz, { hour: undefined, minute: undefined })
const monthDay = (at: Date, tz: string) => formatDateTime(at, tz, { weekday: undefined, hour: undefined, minute: undefined })

function bookedList(rows: { playerName: string; startsAt: Date; timezone: string }[]): string {
  if (rows.length <= 3) return rows.map((r) => `${r.playerName}, ${shortDay(r.startsAt, r.timezone)}`).join('; ')
  const names = [...new Set(rows.map((r) => r.playerName))]
  const who = names.length > 2 ? fill(STOP_SERIES_COPY.families, { count: names.length }) : nameList(names)
  return `${who}, ${shortDay(rows[0].startsAt, rows[0].timezone)} – ${shortDay(rows.at(-1)!.startsAt, rows.at(-1)!.timezone)}`
}

export interface StopPreview { title: string; body: string; bookedCount: number; cancelLabel: string | null; keepLabel: string | null; backLabel: string }

export async function stopPreview(db: Db, providerId: string, offeringId: string): Promise<StopPreview> {
  const offering = await requireOwnOffering(db, providerId, offeringId)
  const booked = await bookedSessions(db, offeringId)
  const name = await seriesName(db, offering, booked)
  const title = name ? fill(STOP_SERIES_COPY.title, { series: name }) : offering.repeatWeekdays?.length ? fill(STOP_SERIES_COPY.title, { series: offering.title }) : STOP_SERIES_COPY.titlePlain
  if (!booked.length) {
    return { title, body: fill(STOP_SERIES_COPY.bodyEmpty, { lessons: plural(offering, 2) }), bookedCount: 0, cancelLabel: null, keepLabel: STOP_SERIES_COPY.stop, backLabel: STOP_SERIES_COPY.back }
  }
  const all = await bookedRows(db, booked)
  const confirmedSessions = new Set(all.filter((r) => r.status !== 'invited').map((r) => r.sessionId))
  const one = confirmedSessions.size === 1
  const rows = all.filter((r) => r.status !== 'invited')
  const invites = all.filter((r) => r.status === 'invited')
  const head = rows.length ? fill(rows.length === 1 ? STOP_SERIES_COPY.bodyBookedOne : STOP_SERIES_COPY.bodyBookedMany, { count: rows.length, lessons: plural(offering, rows.length), list: bookedList(rows) }) : null
  const invitesText = invites.length ? fill(invites.length === 1 ? STOP_SERIES_COPY.invitesOne : STOP_SERIES_COPY.invitesMany, { count: invites.length, who: inviteeName(invites) }) : null
  const ask = rows.length ? (rows.length === 1 ? STOP_SERIES_COPY.askOne : STOP_SERIES_COPY.askMany) : STOP_SERIES_COPY.askInvites
  return {
    title,
    body: [head, invitesText, ask, ...moneyLines(rows)].filter(Boolean).join(' '),
    bookedCount: confirmedSessions.size,
    cancelLabel: !confirmedSessions.size ? STOP_SERIES_COPY.withdrawStop : one ? STOP_SERIES_COPY.cancelOne : fill(STOP_SERIES_COPY.cancelAll, { count: confirmedSessions.size }),
    keepLabel: !confirmedSessions.size ? null : one ? STOP_SERIES_COPY.keepOne : STOP_SERIES_COPY.keep,
    backLabel: STOP_SERIES_COPY.back,
  }
}

export async function archiveOffering(db: Db, providerId: string, offeringId: string, cancelBooked = false): Promise<{ keptWithBookings: number; cancelledCount: number; message: string; effects: Effects }> {
  const offering = await requireOwnOffering(db, providerId, offeringId)
  return tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
    await t.query(`UPDATE offerings SET status = 'archived', updated_at = now() WHERE id = $1`, [offeringId])
    await t.query(
      `DELETE FROM sessions WHERE offering_id = $1 AND starts_at > now() AND status = 'scheduled'
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id)`, [offeringId])
    const effects = noEffects()
    const booked = await bookedSessions(t, offeringId)
    if (cancelBooked && booked.length) {
      const who = await bookers(t, booked)
      const families = await familiesOf(t, booked)
      const before = await bookedRows(t, booked)
      const withdrawn = before.filter((r) => r.status === 'invited').map((r) => r.bookingId)
      if (withdrawn.length) await t.query(`UPDATE bookings SET invite_withdrawn = true WHERE id = ANY($1)`, [withdrawn])
      const paidBefore = new Map(families.map((f) => [f.userId, before.filter((r) => r.payerId === f.userId)]))
      const gone: string[] = []
      for (const id of booked) {
        const res = await cancelSession(t, providerId, id, null, { quiet: true })
        addEffects(effects, res.effects)
        gone.push(...res.bookingIds)
      }
      await postBookingCard(t, { bookingIds: gone, card: 'cancelled' })
      await notifyFamilies(t, families, 'session.cancelled',
        (f) => fill(STOP_SERIES_COPY.noticeTitle, { series: offering.title, coach: f.providerName }),
        async (f) => {
          const everything = paidBefore.get(f.userId) ?? []
          const mine = everything.filter((r) => r.status !== 'invited')
          const invited = everything.filter((r) => r.status === 'invited')
          const tz = everything[0]?.timezone ?? offering.timezone
          const whenOf = (dates: Date[]) => (dates.length === 1 ? shortDay(dates[0], tz) : `${shortDay(dates[0], tz)}${dates.length > 2 ? ', ' : ' and '}${dates.slice(1).map((d) => monthDay(d, tz)).join(', ')}`)
          const kid = f.you ? 'Your' : `${f.name}’s`
          const line = [
            mine.length ? fill(mine.length === 1 ? STOP_SERIES_COPY.noticeOne : STOP_SERIES_COPY.noticeMany, { whose: kid, when: whenOf(mine.map((r) => r.startsAt)) }) : null,
            invited.length ? fill(invited.length === 1 ? STOP_SERIES_COPY.noticeInviteOne : STOP_SERIES_COPY.noticeInvitesMany, { count: invited.length, when: datesList(invited.map((r) => r.startsAt), tz) }) : null,
          ].filter(Boolean).join(' ')
          const back = await moneyBackLine(t, f)
          const credit = mine.some((r) => r.paymentStatus === 'credit')
          const paid = mine.some((r) => r.paymentStatus === 'paid' || r.paymentStatus === 'paid_external' || (r.sentAt && !r.notReceivedAt))
          const money = back || (credit ? STOP_SERIES_COPY.noticePackage : paid || !mine.length ? '' : STOP_SERIES_COPY.noticeNothing)
          return [line, money].filter(Boolean).join(' ')
        }, `${offeringId}:stop`)
      await cancelLeftovers(t, offeringId)
      const message = fill(STOP_SERIES_COPY.doneCancelled, { count: booked.length, lessons: plural(offering, booked.length), who: whoText(who), was: who.length === 1 ? 'was' : 'were' })
      return { keptWithBookings: 0, cancelledCount: booked.length, message, effects }
    }
    const open = await bookedRows(t, booked)
    const invites = open.filter((r) => r.status === 'invited')
    if (invites.length) {
      const families = new Map<string, StopRow[]>()
      for (const r of invites) families.set(r.payerId, [...(families.get(r.payerId) ?? []), r])
      await t.query(`UPDATE bookings SET status = 'cancelled', invite_withdrawn = true, cancelled_at = now(), offer_expires_at = NULL, updated_at = now() WHERE id = ANY($1) AND status = 'invited'`, [invites.map((r) => r.bookingId)])
      const coachName = (await t.query<{ name: string }>(`SELECT u.display_name AS name FROM providers p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [providerId]))[0].name
      for (const [userId, rows] of families) {
        await enqueue(t, { userId, kind: 'session.cancelled', title: fill(STOP_SERIES_COPY.noticeTitle, { series: offering.title, coach: coachName }),
          body: [fill(rows.length === 1 ? STOP_SERIES_COPY.noticeInviteOne : STOP_SERIES_COPY.noticeInvitesMany, { count: rows.length, when: datesList(rows.map((r) => r.startsAt), rows[0].timezone) }),
            ...staysLines(open.filter((r) => r.status !== 'invited' && r.payerId === userId))].join(' '),
          link: bookingPath(rows[0].bookingId), dedupeKey: `series:${offeringId}:stop-invites:${userId}` })
      }
    }
    const kept = await bookedSessions(t, offeringId, true)
    await cancelLeftovers(t, offeringId)
    const message = kept.length ? fill(kept.length === 1 ? STOP_SERIES_COPY.doneKeptOne : STOP_SERIES_COPY.doneKept, { count: kept.length, lessons: plural(offering, kept.length) }) : STOP_SERIES_COPY.done
    return { keptWithBookings: kept.length, cancelledCount: 0, message, effects }
  })
}

function staysLines(rows: StopRow[]): string[] {
  const kids = new Map<string, StopRow[]>()
  for (const r of rows) kids.set(r.playerName, [...(kids.get(r.playerName) ?? []), r])
  return [...kids.values()].map((mine) => {
    const whose = mine[0].playerName === mine[0].payerName ? 'Your' : `${mine[0].playerName.trim().split(/\s+/)[0] || mine[0].playerName}’s`
    const tz = mine[0].timezone
    return mine.length === 1
      ? fill(STOP_SERIES_COPY.noticeStaysOne, { whose, when: monthDay(mine[0].startsAt, tz) })
      : fill(STOP_SERIES_COPY.noticeStaysMany, { whose, when: datesList(mine.map((r) => r.startsAt), tz) })
  })
}
