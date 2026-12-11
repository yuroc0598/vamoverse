import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import type { SentMethod } from '@/lib/pay-methods'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { movedWording } from '../messaging/group-events'
import { postSystemMessage } from '../messaging/system'
import { postUpdate, type PostUpdateResult } from '../messaging/updates'
import type { SessionView } from '../schedule/sessions'

const first = (name: string) => name.trim().split(/\s+/)[0] || name

type BookingLite = {
  id: string
  providerId: string
  playerId: string | null
  playerName: string
  bookedByUserId: string
}

async function parties(t: Db, booking: Pick<BookingLite, 'playerId' | 'bookedByUserId' | 'playerName'>): Promise<{ familyUserId: string; familyName: string }> {
  const [p] = booking.playerId
    ? await t.query<{ user: string | null; guardian: string | null }>(
      `SELECT user_id AS "user", guardian_user_id AS "guardian" FROM players WHERE id = $1`, [booking.playerId])
    : []
  const familyUserId = p?.guardian ?? p?.user ?? booking.bookedByUserId
  const [u] = await t.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = $1`, [familyUserId])
  return { familyUserId, familyName: first(u?.name ?? booking.playerName) }
}

const when = (startsAt: Date, timezone: string): string => formatDateTime(new Date(startsAt), timezone)

export async function postBookingConfirmedUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'title' | 'startsAt' | 'timezone'>,
  actor: 'coach' | 'family',
): Promise<PostUpdateResult> {
  const { familyUserId, familyName } = await parties(t, booking)
  return postUpdate(t, {
    kind: 'booking_confirmed', eventKey: `booking_confirmed:${booking.id}:confirmed`, actor,
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item: session.title, coach: first(session.providerName), when: when(session.startsAt, session.timezone) },
    subject: { type: 'booking', id: booking.id },
  })
}

export async function postInviteUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'title'>,
): Promise<boolean> {
  const { familyUserId, familyName } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'invite', eventKey: `invite:${booking.id}:invited`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item: session.title, coach: first(session.providerName) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postBookingCancelledUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'title' | 'startsAt' | 'timezone'>,
): Promise<boolean> {
  const { familyUserId } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'booking_cancelled', eventKey: `booking_cancelled:${booking.id}:cancelled`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { item: session.title, coach: first(session.providerName), when: when(session.startsAt, session.timezone) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postBookingMovedUpdate(
  t: Db, booking: BookingLite,
  session: Pick<SessionView, 'providerId' | 'providerName' | 'title' | 'startsAt' | 'timezone'>, from: Date,
): Promise<boolean> {
  const { familyUserId } = await parties(t, booking)
  const words = movedWording(new Date(from), new Date(session.startsAt), session.timezone)
  const r = await postUpdate(t, {
    kind: 'booking_moved', eventKey: `booking_moved:${booking.id}:to${new Date(session.startsAt).getTime()}`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { item: session.title, coach: first(session.providerName), from: words.from, to: words.to, day: words.day },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postConfirmUpdateOrSystem(
  t: Db, bookings: BookingLite[],
  session: Pick<SessionView, 'providerId' | 'providerName' | 'title' | 'startsAt' | 'timezone'>,
  actor: 'coach' | 'family',
): Promise<void> {
  const missing: string[] = []
  for (const b of bookings) {
    const r = await postBookingConfirmedUpdate(t, b, session, actor)
    if (r.posted.length === 0 && r.skipped === 'no_thread') missing.push(b.id)
  }
  if (missing.length) await postSystemMessage(t, { kind: 'booked', bookingIds: missing })
}

export async function postConfirmUpdateOrSystemForIds(t: Db, bookingIds: string[], actor: 'coach' | 'family'): Promise<void> {
  if (!bookingIds.length) return
  const rows = await t.query<BookingLite & { sProvider: string; sProviderName: string; sTitle: string; sStartsAt: Date; sTimezone: string }>(
    `SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId",
      s.provider_id AS "sProvider", u.display_name AS "sProviderName", o.title AS "sTitle", s.starts_at AS "sStartsAt", o.timezone AS "sTimezone"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.id = ANY($1)`, [bookingIds])
  const missing: string[] = []
  for (const r of rows) {
    const session = { providerId: r.sProvider, providerName: r.sProviderName, title: r.sTitle, startsAt: r.sStartsAt, timezone: r.sTimezone }
    const posted = await postBookingConfirmedUpdate(t, r, session, actor)
    if (posted.posted.length === 0 && posted.skipped === 'no_thread') missing.push(r.id)
  }
  for (const id of bookingIds.filter((x) => !rows.some((r) => r.id === x))) missing.push(id)
  if (missing.length) await postSystemMessage(t, { kind: 'booked', bookingIds: missing })
}

export async function postPaymentSentUpdate(
  t: Db, booking: Pick<BookingLite, 'id' | 'providerId' | 'playerId' | 'playerName' | 'bookedByUserId'>,
  session: Pick<SessionView, 'providerId' | 'title'>, amountCents: number, method: SentMethod,
): Promise<boolean> {
  const { familyUserId, familyName } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'payment_sent', eventKey: `payment_sent:${booking.id}:sent`, actor: 'family',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item: session.title, amount: formatMoney(amountCents), method: PAY_METHOD_LABELS[method] },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}
