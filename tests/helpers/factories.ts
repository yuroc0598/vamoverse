import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { ensureActor, loadActor, type Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'
import { addDays, DEFAULT_TIME_ZONE, todayIn } from '@/lib/time'
import { businessNow } from '@/server/business-clock'
import { simulate } from '@/server/modules/payments/simulator'
import { applyAccountStatus } from '@/server/modules/payments/settlement'
import { as } from './run'

let counter = 0

export async function makeUser(name = 'Player', opts: { onboard?: boolean; verified?: boolean } = {}): Promise<Actor> {
  const n = ++counter
  let actor = await ensureActor(db, { id: newId('usr'), email: `${name.toLowerCase().replace(/\W/g, '')}${n}@example.com`, name })
  if (opts.verified !== false) actor = await verifyMobile(actor, `+1415555${String(n).padStart(4, '0')}`)
  if (opts.onboard === false) return actor
  return (await as(actor)('onboarding.complete', { displayName: name, adult: true, playsTennis: true, level: { tier: 'intermediate' } }))!.actor
}

export async function makeProvider(name = 'Coach Alex', opts: { coaching?: boolean; hitting?: boolean; paySetUp?: boolean } = {}): Promise<ProviderActor> {
  const user = await makeUser(name, { onboard: false })
  const done = await as(user)('onboarding.complete', {
    displayName: name, adult: true, offersCoaching: opts.coaching ?? true, offersHitting: opts.hitting ?? false, playsTennis: false,
  })
  if (opts.paySetUp !== false) await db.query(`UPDATE providers SET pay_setup_at = now() WHERE user_id = $1`, [user.userId])
  return done!.actor as ProviderActor
}

export async function verifyMobile(actor: Actor, phone: string): Promise<Actor> {
  await db.query(`UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = COALESCE(password_set_at, now()) WHERE id = $1`, [actor.userId, phone])
  return (await loadActor(db, actor.userId))!
}

export async function connectPayouts(provider: ProviderActor): Promise<void> {
  await as(provider)('payouts.connect', {})
  await simulate(db, 'connect', provider.providerId)
}

export async function setPayouts(provider: ProviderActor, enabled: boolean): Promise<void> {
  const [row] = await db.query<{ a: string }>(`SELECT stripe_account_id AS a FROM providers WHERE id = $1`, [provider.providerId])
  await applyAccountStatus(db, row.a, enabled, enabled)
}

export async function payCheckout(checkoutUrl: string | null): Promise<void> {
  const id = new URL(checkoutUrl!).searchParams.get('id')!
  await simulate(db, 'checkout', id)
}

export async function makeSeries(provider: ProviderActor, overrides: Record<string, unknown> = {}) {
  const { offering } = await as(provider)('offerings.create', {
    kind: 'group', title: 'Clinic', capacity: 2, priceCents: 0, methods: [],
    startDate: inDays(2), startTime: '18:00', durationMinutes: 60, allowOverlap: true, holidays: 'keep', ...overrides,
  } as never)
  const sessions = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [offering.id])
  return { offering, sessionIds: sessions.map((s) => s.id) }
}

export async function makePaidSeries(overrides: Record<string, unknown> = {}) {
  const coach = await makeProvider()
  await connectPayouts(coach)
  return { coach, ...(await makeSeries(coach, { methods: ['card'], priceCents: 4000, ...overrides })) }
}

export async function forceBooking(sessionId: string, player: Actor): Promise<string> {
  const id = newId('bkg')
  await db.query(
    `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, card_timing, price_cents)
     SELECT $1, s.id, s.offering_id, s.provider_id, $3, $4, $5, 'confirmed', o.pay_methods[1], CASE WHEN o.pay_methods[1] = 'card' THEN o.card_timing END, s.price_cents
     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $2`,
    [id, sessionId, player.playerId, player.displayName, player.userId])
  return id
}

export async function moveSessionSoon(sessionId: string, hours = 2): Promise<void> {
  await db.query(`UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2) + interval '1 hour' WHERE id = $1`, [sessionId, hours])
}

export async function bookPayAfterPrivate() {
  const coach = await makeProvider()
  await connectPayouts(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['card'], cardTiming: 'after_session', priceCents: 9000 })
  const maya = await makeUser('Maya')
  const booked = await as(maya)('bookings.create', { sessionId })
  await payCheckout(booked.checkoutUrl)
  return { coach, maya, sessionId, bookingId: booked.booking.id }
}

export async function startSession(sessionId: string, hoursAgo = 1): Promise<void> {
  await db.query(`UPDATE sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2) + interval '1 hour' WHERE id = $1`, [sessionId, hoursAgo])
}

export async function notificationsFor(userId: string): Promise<string[]> {
  return (await db.query<{ kind: string }>(`SELECT kind FROM notifications WHERE user_id = $1 ORDER BY created_at`, [userId])).map((r) => r.kind)
}

export async function verifySafety(provider: ProviderActor): Promise<void> {
  await db.query(`UPDATE providers SET safety_status = 'verified' WHERE id = $1`, [provider.providerId])
}

export const inDays = (days: number): string => addDays(todayIn(DEFAULT_TIME_ZONE, businessNow()), days)

export async function answerClaimChecks(coach: ProviderActor): Promise<number> {
  const open = await db.query<{ id: string }>(`SELECT id FROM claim_checks WHERE provider_id = $1 AND answered_at IS NULL ORDER BY created_at`, [coach.providerId])
  for (const c of open) await as(coach)('money.claimAnswer', { checkId: c.id, got: true })
  return open.length
}

export async function openPayWindow(sessionId: string): Promise<void> {
  await db.query(`UPDATE providers SET cancel_window_hours = 168, late_cancel_fee_pct = 0 WHERE id = (SELECT provider_id FROM sessions WHERE id = $1)`, [sessionId])
}

export async function openPayWindowKeepFee(sessionId: string): Promise<void> {
  await db.query(`UPDATE providers SET cancel_window_hours = 168 WHERE id = (SELECT provider_id FROM sessions WHERE id = $1)`, [sessionId])
}

export async function inviteCode(provider: ProviderActor): Promise<string> {
  const [row] = await db.query<{ code: string }>(`SELECT invite_code AS code FROM providers WHERE id = $1`, [provider.providerId])
  return row.code
}

export async function joinedJunior(coach: ProviderActor) {
  const dave = await makeUser('Dave Kim')
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
  await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
  return { dave, leo }
}

export async function legacyNotReceived(target: { bookingId?: string; registrationId?: string; orderId?: string }): Promise<void> {
  const set = `sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now()`
  if (target.bookingId) await db.query(`UPDATE bookings SET ${set} WHERE id = $1`, [target.bookingId])
  if (target.registrationId) await db.query(`UPDATE event_registrations SET ${set} WHERE id = $1`, [target.registrationId])
  if (target.orderId) {
    await db.query(`UPDATE bookings SET ${set} WHERE order_id = $1`, [target.orderId])
    await db.query(`UPDATE event_registrations SET ${set} WHERE order_id = $1`, [target.orderId])
  }
}
