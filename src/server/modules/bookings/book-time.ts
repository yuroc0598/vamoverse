import { z } from 'zod'
import { PAY_METHODS } from '@/lib/pay-methods'
import { zonedParts } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { ERROR_REASONS } from '@/lib/format'
import { readAvailability } from '../availability/derive'
import { openAvailability, providerTerms, termsFor } from '../availability/open'
import { courtTag, readSlot, type SlotClaims } from '../availability/slot-token'
import { listCourts } from '../providers/courts'
import { eitherBlocked, requireNotBlocked } from '../clients/blocks'
import { getPaid } from '../payments/payhow'
import { requireCanTakeBookings } from '../providers/setup'
import { createOffering, offeringInput } from '../schedule/offerings'
import { releaseEmptyVirtual } from '../schedule/virtual'
import type { Actor } from '../users/accounts'
import { requireManagedPlayer, type Player } from '../users/players'
import { bookingCheckoutUrl } from './checkout'
import { lockSession, placeBooking, requireBooking } from './engine'
import { bookingPath } from './links'
import { prepaidBalance, requirePrepaidChoice } from './prepaid'

export const bookTimeInput = z.object({
  slotToken: z.string().min(20).max(1200),
  playerId: z.string().nullish(),
  useCredit: z.boolean().default(false),
  method: z.enum(PAY_METHODS).nullish(),
  requestId: z.string().min(8).max(64).optional(),
})

const GONE = `('cancelled','late_cancelled','expired','declined')`

class Replay { constructor(readonly bookingId: string) {} }

class Unavailable { constructor(readonly reason: 'time_unavailable') {} }

const unavailable = (nextAvailableDate: string | null) => fail.conflict('That time was just taken. Pick another time.', { reason: 'time_unavailable', nextAvailableDate })

async function nextOpen(db: Db, actor: Actor, claims: SlotClaims, now: Date): Promise<string | null> {
  try {
    const slug = (await maybeOne<{ slug: string }>(db, `SELECT slug FROM providers WHERE id = $1`, [claims.p]))?.slug
    if (!slug) return null
    return (await openAvailability(db, actor, { slug, role: claims.r, days: 42 }, now)).nextAvailableDate
  } catch {
    return null
  }
}

function output(booking: Awaited<ReturnType<typeof requireBooking>>, checkoutUrl: string | null, message: string) {
  const { status } = booking
  return {
    order: null, booking, bookings: [booking], checkoutBookingIds: checkoutUrl ? [booking.id] : [],
    waitlisted: status === 'waitlisted' ? [booking] : [], requested: status === 'requested' ? [booking] : [],
    message, checkoutUrl, manageUrl: bookingPath(booking.id),
  }
}

export async function bookTime(db: Db, actor: Actor, input: z.output<typeof bookTimeInput>, rules: { requireLevel: (player: Player) => void }, now = new Date()) {
  const claims = readSlot(input.slotToken)
  if (!claims) throw unavailable(null)
  if (actor.providerId === claims.p) throw fail.forbidden(ERROR_REASONS.own_session, { reason: 'own_session' })
  const player = await requireManagedPlayer(db, actor, input.playerId ?? actor.playerId)
  rules.requireLevel(player)
  await requireNotBlocked(db, claims.p, actor.userId)
  const terms = await providerTerms(db, claims.p)
  if (await eitherBlocked(db, actor.userId, terms.userId)) throw fail.forbidden()
  await requireCanTakeBookings(db, claims.p, claims.$)
  const methods = (await getPaid(db, claims.p)).methods.filter((m) => m.on).map((m) => m.method)
  const court = claims.c ? (await listCourts(db, claims.p)).find((x) => courtTag(x.id) === claims.c) : null
  if (!court) throw unavailable(await nextOpen(db, actor, claims, now))
  const zone = (await maybeOne<{ timezone: string }>(db, `SELECT timezone FROM providers WHERE id = $1`, [claims.p]))!.timezone
  const start = new Date(claims.s)
  const parts = zonedParts(start, zone)
  const spec = offeringInput.parse({
    kind: claims.r, title: claims.r === 'hitting' ? 'Paid hitting' : 'Private lesson', capacity: 1, priceCents: claims.$, methods: claims.$ > 0 ? methods : [],
    acceptsCredits: claims.$ > 0, audience: player.guardianUserId ? 'juniors' : 'adults', visibility: 'invite', courtId: court.id,
    startDate: parts.date, startTime: parts.time.slice(0, 5), durationMinutes: claims.m, slotsPerDay: 1,
  })
  const replay = (t: Db) => maybeOne<{ id: string }>(t,
    `SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE o.provider_id = $1 AND o.booked_from_availability AND s.starts_at = $2 AND s.ends_at = $3 AND b.player_id = $4 AND b.status NOT IN ${GONE} LIMIT 1`,
    [claims.p, claims.s, claims.e, player.id])
  let locked = false
  try {
    const made = await createOffering(db, claims.p, spec, async (t, offering) => {
      await t.query(`UPDATE offerings SET booked_from_availability = true WHERE id = $1`, [offering.id])
      const sessionId = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [offering.id]))[0].id
      const session = await lockSession(t, sessionId)
      const useCredit = input.useCredit && session.priceCents > 0 && (!input.method || await prepaidBalance(t, actor.userId, session) > 0)
      if (useCredit) requirePrepaidChoice(session, input.method, true)
      return placeBooking(t, { session, player, bookedByUserId: actor.userId, useCredit, method: input.method })
    }, async (t) => {
      locked = true
      await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [claims.p])
      const again = await replay(t)
      if (again) throw new Replay(again.id)
      await releaseEmptyVirtual(t, claims.p)
      const live = await providerTerms(t, claims.p)
      const role = termsFor(live, claims.r)
      if (!role.offered || role.minutes !== claims.m || role.priceCents !== claims.$) throw new Unavailable('time_unavailable')
      if (start.getTime() <= now.getTime() || parts.time.slice(3, 5) !== '00') throw new Unavailable('time_unavailable')
      const read = await readAvailability(t, claims.p, { from: parts.date, to: parts.date, role: claims.r }, now)
      const day = read.days[0]
      const covered = day?.state === 'known' && day.occurrences.some((o) => o.court.state === 'resolved' && o.court.id === court.id
        && o.fragments.some((f) => f.bookable && new Date(f.startsAt).getTime() <= start.getTime() && new Date(f.endsAt).getTime() >= new Date(claims.e).getTime()))
      if (!covered) throw new Unavailable('time_unavailable')
    })
    const placed = made.extra!
    const checkoutUrl = placed.paymentId ? await bookingCheckoutUrl(db, placed.booking.id) : null
    return output(placed.booking, checkoutUrl, placed.message)
  } catch (error) {
    if (error instanceof Replay) {
      const booking = await requireBooking(db, error.bookingId)
      const pending = await maybeOne<{ id: string }>(db, `SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [booking.id])
      return output(booking, pending ? await bookingCheckoutUrl(db, booking.id) : null, 'Already booked.')
    }
    if (error instanceof Unavailable || (!locked && error instanceof AppError)) throw unavailable(await nextOpen(db, actor, claims, now))
    throw error
  }
}
