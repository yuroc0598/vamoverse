import { formatMoney, PICK_TIME_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { fail } from '../../errors'
import { isClientUser } from '../clients/clients'
import { SESSION_SELECT, type SessionView } from '../schedule/sessions'
import { getPlayer, type Player } from '../users/players'
import { timeRangeText } from '../calendar/coach'
import { checkEligibility } from './eligibility'
import { lockSession, notifyProvider, promoteWaitlist, requireBooking, type Booking } from './engine'
import { SEAT_SQL } from './status'

const LOOK_AHEAD_DAYS = 60
const MAX_TIMES = 20

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

function deadlineOf(booking: Booking, session: SessionView): Date {
  const start = new Date(session.startsAt).getTime()
  return new Date(booking.movedByCoach ? start : start - session.cancelWindowHours * 3_600_000)
}

function tooLate(booking: Booking, session: SessionView): boolean {
  return deadlineOf(booking, session).getTime() <= businessNow().getTime()
}

async function canSee(db: Db, session: SessionView, userId: string): Promise<boolean> {
  if (session.visibility === 'public') return true
  if (session.visibility === 'clients') return isClientUser(db, session.providerId, userId)
  return false
}

async function openTimes(db: Db, booking: Booking, from: SessionView, player: Player | null, onlyId?: string): Promise<SessionView[]> {
  const rows = await db.query<SessionView>(
    `${SESSION_SELECT} WHERE s.provider_id = $1 AND o.kind = $2 AND s.status = 'scheduled' AND s.id <> $3 AND s.price_cents = $4
       AND s.starts_at > $9::timestamptz AND s.starts_at < $9::timestamptz + make_interval(days => $5) AND ($6::text IS NULL OR s.id = $6)
       AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.session_id = s.id AND x.status IN ${SEAT_SQL}
         AND ((x.player_id IS NOT NULL AND x.player_id = $7) OR (x.player_id IS NULL AND x.booked_by_user_id = $8)))
     ORDER BY s.starts_at, s.id LIMIT 200`,
    [booking.providerId, from.kind, from.id, booking.priceCents, LOOK_AHEAD_DAYS, onlyId ?? null, booking.playerId, booking.bookedByUserId, businessNow()])
  const out: SessionView[] = []
  for (const s of rows) {
    if (s.seatsTaken >= s.capacity) continue
    if (booking.payMethod && !s.methods.includes(booking.payMethod)) continue
    if (!(await canSee(db, s, booking.bookedByUserId))) continue
    if (player && !checkEligibility(s, player).ok) continue
    out.push(s)
    if (out.length >= MAX_TIMES) break
  }
  return out
}

export async function moveTargets(db: Db, booking: Booking, session: SessionView) {
  const coach = firstName(session.providerName)
  const when = formatDateTime(session.startsAt, session.timezone)
  const who = booking.playerId && (await getPlayer(db, booking.playerId))?.userId !== booking.bookedByUserId ? firstName(booking.playerName) : 'I'
  const askCoach = { label: PICK_TIME_COPY.askCoach.replace('{coach}', coach), target: { providerId: session.providerId }, draft: PICK_TIME_COPY.draft.replace('{coach}', coach).replace('{who}', who).replace('{when}', when) }
  if (booking.status !== 'confirmed') return { allowed: false, reason: PICK_TIME_COPY.notBooked, deadlineText: null, times: [], askCoach }
  if (tooLate(booking, session)) return { allowed: false, reason: PICK_TIME_COPY.tooLate.replace('{coach}', coach), deadlineText: null, times: [], askCoach }
  const player = booking.playerId ? await getPlayer(db, booking.playerId) : null
  const times = (await openTimes(db, booking, session, player)).map((s) => ({
    sessionId: s.id, startsAt: s.startsAt,
    dayText: formatDateTime(s.startsAt, s.timezone, { hour: undefined, minute: undefined }),
    timeText: timeRangeText(s.startsAt, s.endsAt, s.timezone),
    place: s.locationName, priceText: formatMoney(s.priceCents),
    spotsText: s.capacity > 1 ? PICK_TIME_COPY.spots.replace('{n}', String(s.capacity - s.seatsTaken)).replace('{spots}', s.capacity - s.seatsTaken === 1 ? 'spot' : 'spots') : null,
  }))
  return {
    allowed: true, reason: null,
    deadlineText: PICK_TIME_COPY.until.replace('{when}', formatDateTime(deadlineOf(booking, session), session.timezone)),
    times, askCoach,
  }
}

export async function moveToTime(t: Db, bookingId: string, sessionId: string): Promise<{ booking: Booking; message: string; rescheduledFrom: string | null; rescheduledBy: 'family' | 'coach' | null }> {
  const first = await requireBooking(t, bookingId)
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [first.providerId])
  const current = await requireBooking(t, bookingId)
  if (current.sessionId === sessionId) {
    const sess = await lockSession(t, sessionId)
    const [prev] = await t.query<{ from: Date | null }>(`SELECT moved_from AS "from" FROM bookings WHERE id = $1`, [bookingId])
    return { booking: current, message: PICK_TIME_COPY.alreadyThere,
      rescheduledFrom: prev?.from ? formatDateTime(new Date(prev.from), sess.timezone, { hour: undefined, minute: undefined }) : null,
      rescheduledBy: prev?.from ? (current.movedByCoach ? 'coach' : 'family') : null }
  }
  if (current.sessionId !== first.sessionId) throw fail.conflict(PICK_TIME_COPY.gone, { reason: 'time_unavailable' })
  const [a, b] = [current.sessionId, sessionId].sort()
  const locked = new Map([[a, await lockSession(t, a)], [b, await lockSession(t, b)]])
  const booking = await requireBooking(t, bookingId, { forUpdate: true })
  const from = locked.get(booking.sessionId)
  const to = locked.get(sessionId)
  if (!from || !to) throw fail.conflict(PICK_TIME_COPY.gone, { reason: 'time_unavailable' })
  if (booking.status !== 'confirmed') throw fail.conflict(PICK_TIME_COPY.notBooked, { reason: 'not_booked' })
  if (tooLate(booking, from)) throw fail.conflict(PICK_TIME_COPY.tooLate.replace('{coach}', firstName(from.providerName)), { reason: 'past_deadline' })
  const player = booking.playerId ? await getPlayer(t, booking.playerId) : null
  if (!(await openTimes(t, booking, from, player, sessionId)).length) throw fail.conflict(PICK_TIME_COPY.gone, { reason: 'time_unavailable' })
  await t.query(
    `UPDATE bookings SET session_id = $2, offering_id = $3, moved_by_coach = false, moved_at = NULL, move_answered_at = NULL, move_reminded_at = NULL, moved_from = $4, updated_at = now() WHERE id = $1`,
    [booking.id, to.id, to.offeringId, from.startsAt])
  await promoteWaitlist(t, from)
  const whenTo = formatDateTime(to.startsAt, to.timezone)
  await notifyProvider(t, to, 'booking.moved_by_player', PICK_TIME_COPY.coachTitle.replace('{name}', booking.playerName).replace('{when}', whenTo),
    PICK_TIME_COPY.coachBody.replace('{title}', from.title).replace('{when}', formatDateTime(from.startsAt, from.timezone)), `booking.moved_by_player:${booking.id}:${to.id}`)
  return { booking: (await requireBooking(t, booking.id))!, message: PICK_TIME_COPY.done.replace('{when}', whenTo).replace('{coach}', firstName(from.providerName)),
    rescheduledFrom: formatDateTime(from.startsAt, from.timezone, { hour: undefined, minute: undefined }), rescheduledBy: 'family' as const }
}
