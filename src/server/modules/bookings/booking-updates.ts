import { formatMoney, PAY_METHOD_LABELS, type OfferingKind } from '@/lib/format'
import type { SentMethod } from '@/lib/pay-methods'
import { formatDateTime } from '@/lib/time'
import type { Db } from '../../db'
import { clock, dated, movedWording } from '../messaging/group-events'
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

async function parties(t: Db, booking: Pick<BookingLite, 'playerId' | 'bookedByUserId' | 'playerName'>): Promise<{ familyUserId: string; familyName: string; kid: string; isJunior: boolean }> {
  const [p] = booking.playerId
    ? await t.query<{ user: string | null; guardian: string | null }>(
      `SELECT user_id AS "user", guardian_user_id AS "guardian" FROM players WHERE id = $1`, [booking.playerId])
    : []
  const familyUserId = p?.guardian ?? p?.user ?? booking.bookedByUserId
  const [u] = await t.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = $1`, [familyUserId])
  return { familyUserId, familyName: first(u?.name ?? booking.playerName), kid: first(booking.playerName), isJunior: Boolean(p?.guardian) }
}

const when = (startsAt: Date, timezone: string): string => `${dated(new Date(startsAt), timezone)} at ${clock(new Date(startsAt), timezone)}`

const shortDay = (at: Date, timezone: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(new Date(at))

const fullWeekday = (at: Date, timezone: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'long' }).format(new Date(at))

const KIND_NOUN: Partial<Record<OfferingKind, string>> = { private: 'private lesson', hitting: 'paid hitting' }

// "a private lesson" / "paid hitting" / "Leo’s private lesson"; named offerings keep their title.
const lessonItem = (kind: OfferingKind | undefined, title: string, kid: string, isJunior: boolean): string => {
  if (kind === 'private') return isJunior ? `${kid}’s private lesson` : 'a private lesson'
  if (kind === 'hitting') return isJunior ? `${kid}’s paid hitting` : 'paid hitting'
  return title
}

// "Thu’s private lesson" / "paid hitting" / bare title for named offerings.
const oweItem = (kind: OfferingKind | undefined, title: string, startsAt: Date, timezone: string): string => {
  if (kind === 'private') return `${shortDay(startsAt, timezone)}’s private lesson`
  if (kind === 'hitting') return 'paid hitting'
  return title
}

export async function postBookingConfirmedUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
  actor: 'coach' | 'family',
): Promise<PostUpdateResult> {
  const { familyUserId, familyName, kid, isJunior } = await parties(t, booking)
  return postUpdate(t, {
    kind: 'booking_confirmed', eventKey: `booking_confirmed:${booking.id}:confirmed`, actor,
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item: lessonItem(session.kind, session.title, kid, isJunior), coach: first(session.providerName), when: when(session.startsAt, session.timezone) },
    subject: { type: 'booking', id: booking.id },
  })
}

export async function postInviteUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
): Promise<boolean> {
  const { familyUserId, familyName, kid, isJunior } = await parties(t, booking)
  // Mock 4828/6029: "Alex invited me to a private lesson Thu at 7 PM." — generic
  // lowercase type plus day/time folded into the item; named offerings keep their title.
  // Build 72 (2f frames): a junior invited to a NAMED offering names the kid and
  // the title ("Alex invited Noah to Cardio Tennis."). Build 74: junior private
  // and hitting invites name the kid too ("Alex invited Noah to a private lesson
  // Thu at 7 PM."), keeping the legacy day-time item; only adult self-invites
  // keep the parent form.
  const named = isJunior && session.kind !== 'private' && session.kind !== 'hitting'
  const item = named ? session.title : `${lessonItem(session.kind, session.title, '', false)} ${shortDay(session.startsAt, session.timezone)} at ${clock(new Date(session.startsAt), session.timezone)}`
  const r = await postUpdate(t, {
    kind: 'invite', eventKey: `invite:${booking.id}:invited`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: isJunior ? kid : familyName, item, coach: first(session.providerName), who: isJunior ? kid : 'you' },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postInviteCancelledUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
): Promise<boolean> {
  const { familyUserId, familyName } = await parties(t, booking)
  const item = `${lessonItem(session.kind, session.title, '', false)} ${shortDay(session.startsAt, session.timezone)} at ${clock(new Date(session.startsAt), session.timezone)}`
  const r = await postUpdate(t, {
    kind: 'invite', eventKey: `invite:${booking.id}:cancelled`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item, coach: first(session.providerName), state: 'cancelled', who: 'you' },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postBookingCancelledUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
): Promise<boolean> {
  const { familyUserId, kid, isJunior } = await parties(t, booking)
  const item = lessonItem(session.kind, session.title, kid, isJunior)
  const oneOnOne = session.kind === 'private' || session.kind === 'hitting'
  const r = await postUpdate(t, {
    kind: 'booking_cancelled', eventKey: `booking_cancelled:${booking.id}:cancelled`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { item, coach: first(session.providerName), when: when(session.startsAt, session.timezone), mine: oneOnOne ? (isJunior ? item : `your ${KIND_NOUN[session.kind] ?? 'lesson'}`) : item },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postBookingMovedUpdate(
  t: Db, booking: BookingLite,
  session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>, from: Date,
): Promise<boolean> {
  const { familyUserId, kid, isJunior } = await parties(t, booking)
  const words = movedWording(new Date(from), new Date(session.startsAt), session.timezone)
  const oneOnOne = session.kind === 'private' || session.kind === 'hitting'
  const newStart = new Date(session.startsAt)
  const date = oneOnOne ? ` ${dated(newStart, session.timezone)}` : ''
  const mine = oneOnOne
    ? (isJunior ? `${kid}’s lesson` : 'your lesson')
    : (isJunior ? `${kid}’s ${fullWeekday(newStart, session.timezone)} group` : `your ${fullWeekday(newStart, session.timezone)} group`)
  const r = await postUpdate(t, {
    kind: 'booking_moved', eventKey: `booking_moved:${booking.id}:to${new Date(session.startsAt).getTime()}`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { item: lessonItem(session.kind, session.title, kid, isJunior), coach: first(session.providerName), from: words.from, to: clock(newStart, session.timezone), date,
      day: dated(new Date(session.startsAt), session.timezone), mine,
      headline: session.kind === 'hitting' ? 'Hitting moved' : `${shortDay(from, session.timezone)} lesson moved` },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postConfirmUpdateOrSystem(
  t: Db, bookings: BookingLite[],
  session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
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
  const rows = await t.query<BookingLite & { sProvider: string; sProviderName: string; sKind: OfferingKind; sTitle: string; sStartsAt: Date; sTimezone: string }>(
    `SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName", b.booked_by_user_id AS "bookedByUserId",
      s.provider_id AS "sProvider", u.display_name AS "sProviderName", o.kind AS "sKind", o.title AS "sTitle", s.starts_at AS "sStartsAt", o.timezone AS "sTimezone"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.id = ANY($1)`, [bookingIds])
  const missing: string[] = []
  for (const r of rows) {
    const session = { providerId: r.sProvider, providerName: r.sProviderName, kind: r.sKind, title: r.sTitle, startsAt: r.sStartsAt, timezone: r.sTimezone }
    const posted = await postBookingConfirmedUpdate(t, r, session, actor)
    if (posted.posted.length === 0 && posted.skipped === 'no_thread') missing.push(r.id)
  }
  for (const id of bookingIds.filter((x) => !rows.some((r) => r.id === x))) missing.push(id)
  if (missing.length) await postSystemMessage(t, { kind: 'booked', bookingIds: missing })
}

export async function postPaymentReceivedUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'providerName' | 'title'>, amountCents: number,
): Promise<boolean> {
  const { familyUserId, familyName } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'payment_received', eventKey: `payment_received:${booking.id}:received`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item: session.title, amount: formatMoney(amountCents), coach: first(session.providerName) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postRefundUpdate(
  t: Db, booking: BookingLite,
  session: Pick<SessionView, 'providerId' | 'providerName' | 'startsAt' | 'timezone'>,
  amountCents: number, keySuffix: string,
): Promise<boolean> {
  const { familyUserId, familyName } = await parties(t, booking)
  const item = `${formatDateTime(new Date(session.startsAt), session.timezone, { weekday: undefined, hour: undefined, minute: undefined })}’s lesson`
  const r = await postUpdate(t, {
    kind: 'refund', eventKey: `refund:${booking.id}:${keySuffix}`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item, amount: formatMoney(amountCents), coach: first(session.providerName) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postWaitlistUpdate(
  t: Db, booking: BookingLite, session: Pick<SessionView, 'providerId' | 'title'>, position: number,
): Promise<boolean> {
  const { familyUserId, familyName } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'waitlist', eventKey: `waitlist:${booking.id}:spot`, actor: 'system',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, position: String(position), item: session.title },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postPaymentRemindUpdate(
  t: Db, booking: BookingLite,
  session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
  amountCents: number, keySuffix: string, familyName: string,
): Promise<boolean> {
  const { familyUserId } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'payment_remind', eventKey: `payment_remind:${booking.id}:${keySuffix}`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: first(familyName), item: oweItem(session.kind, session.title, new Date(session.startsAt), session.timezone), coach: first(session.providerName), amount: formatMoney(amountCents) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}

export async function postDisputeUpdate(
  t: Db, booking: BookingLite,
  session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title' | 'startsAt' | 'timezone'>,
  amountCents: number, keySuffix: string, familyName: string,
): Promise<boolean> {
  const { familyUserId } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'dispute', eventKey: `dispute:${booking.id}:${keySuffix}`, actor: 'coach',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: first(familyName), item: oweItem(session.kind, session.title, new Date(session.startsAt), session.timezone), coach: first(session.providerName), amount: formatMoney(amountCents) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}
export async function postPaymentSentUpdate(
  t: Db, booking: Pick<BookingLite, 'id' | 'providerId' | 'playerId' | 'playerName' | 'bookedByUserId'>,
  session: Pick<SessionView, 'providerId' | 'providerName' | 'kind' | 'title'>, amountCents: number, method: SentMethod,
): Promise<boolean> {
  const { familyUserId, familyName, kid, isJunior } = await parties(t, booking)
  const r = await postUpdate(t, {
    kind: 'payment_sent', eventKey: `payment_sent:${booking.id}:sent`, actor: 'family',
    target: { direct: { providerId: session.providerId, familyUserId } },
    params: { family: familyName, item: lessonItem(session.kind, session.title, kid, isJunior), amount: formatMoney(amountCents), method: PAY_METHOD_LABELS[method], coach: first(session.providerName) },
    subject: { type: 'booking', id: booking.id },
  })
  return r.posted.length > 0
}
