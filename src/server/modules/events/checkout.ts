import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { createCheckoutPayment, openCheckout } from '../payments/core'
import { returnUrl } from '../../return-url'
import { getEventRow } from './events'
import { registrationPath } from './links'
import { getRegistration } from './registrations'

const MIN_CHECKOUT_MS = 31 * 60_000
const MAX_CHECKOUT_MS = 23 * 3_600_000

async function open(db: Db, regId: string, paymentId: string, until: Date | null): Promise<string> {
  const reg = (await getRegistration(db, regId))!
  const event = (await getEventRow(db, reg.eventId))!
  const deadline = (until ?? new Date()).getTime()
  return openCheckout(db, paymentId, {
    description: `${event.title} · ${reg.playerName}`,
    successUrl: returnUrl(`${registrationPath(regId)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(`/e/${event.id}`, 'cancelled'),
    expiresAt: new Date(Math.min(Date.now() + MAX_CHECKOUT_MS, Math.max(Date.now() + MIN_CHECKOUT_MS, deadline))),
  })
}

export async function registrationCheckoutUrl(db: Db, regId: string): Promise<string> {
  const reg = await getRegistration(db, regId)
  if (!reg) throw fail.notFound('Sign-up')
  if (!['held', 'offered'].includes(reg.status) || reg.paymentStatus !== 'due') {
    throw fail.conflict(reg.status === 'confirmed' ? 'This sign-up is already confirmed.' : 'This sign-up can no longer be paid.', { reason: 'not_payable' })
  }
  const row = await maybeOne<{ holdExpiresAt: Date | null; offerExpiresAt: Date | null }>(db,
    `SELECT hold_expires_at AS "holdExpiresAt", offer_expires_at AS "offerExpiresAt" FROM event_registrations WHERE id = $1`, [regId])
  let pending = await maybeOne<{ id: string }>(db, `SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout' AND amount_cents = $2 ORDER BY created_at DESC LIMIT 1`, [regId, reg.priceCents])
  if (!pending) {
    pending = { id: await tx((t) => createCheckoutPayment(t, { providerId: reg.providerId, payerUserId: reg.bookedByUserId, purpose: 'event', amountCents: reg.priceCents, registrationId: regId })) }
  }
  return open(db, regId, pending.id, row?.holdExpiresAt ?? row?.offerExpiresAt ?? null)
}

export async function registrationBalanceUrl(db: Db, regId: string): Promise<string> {
  const reg = await getRegistration(db, regId)
  if (!reg) throw fail.notFound('Sign-up')
  if (reg.status !== 'confirmed' || (reg.paymentStatus !== 'due' && reg.paymentStatus !== 'failed')) throw fail.conflict('Nothing is owed on this sign-up.', { reason: 'nothing_owed' })
  const takesCards = await maybeOne<{ ok: boolean; card: boolean }>(db,
    `SELECT pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AS ok, 'card' = ANY(e.pay_methods) AS card
     FROM providers pr JOIN events e ON e.id = $2 WHERE pr.id = $1`, [reg.providerId, reg.eventId])
  if (!takesCards?.card) throw fail.badRequest('This event doesn’t take card payments. Please pay the organizer directly.', { reason: 'method_not_accepted', method: 'card' })
  if (!takesCards.ok) throw fail.conflict('The organizer doesn’t take card payments in the app. Please pay them directly.', { reason: 'coach_cannot_take_cards' })
  const amount = reg.balanceDueCents ?? reg.priceCents
  let pending = await maybeOne<{ id: string }>(db,
    `SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout' AND amount_cents = $2 ORDER BY created_at DESC LIMIT 1`, [regId, amount])
  if (!pending) pending = { id: await tx((t) => createCheckoutPayment(t, { providerId: reg.providerId, payerUserId: reg.bookedByUserId, purpose: 'event', amountCents: amount, registrationId: regId })) }
  return open(db, regId, pending.id, null)
}
