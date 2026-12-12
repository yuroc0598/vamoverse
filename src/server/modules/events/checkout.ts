import { CLAIMS_COPY } from '@/lib/format'
import { sentClaimOf } from '../payments/direct'
import { cardFeeNow } from '@/lib/fees'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { createCheckoutPayment, expireCheckouts, openCheckout } from '../payments/core'
import { cancelOrderCheckouts, feeShares, orderHasOpenClaim, playersText, reshareOrder, reuseGroup } from '../payments/orders'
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
    cancelUrl: returnUrl(`${registrationPath(regId)}&checkout=cancelled`, 'cancelled'),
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
  let pending = await maybeOne<{ id: string }>(db, `SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout' AND amount_cents = $2 ORDER BY created_at DESC, id DESC LIMIT 1`, [regId, reg.priceCents])
  if (!pending) {
    pending = { id: await tx((t) => createCheckoutPayment(t, { providerId: reg.providerId, payerUserId: reg.bookedByUserId, purpose: 'event', amountCents: reg.priceCents, registrationId: regId })) }
  }
  return open(db, regId, pending.id, row?.holdExpiresAt ?? row?.offerExpiresAt ?? null)
}

export async function registrationBalanceUrl(db: Db, regId: string): Promise<string> {
  const pendingId = await tx(async (t) => {
    const head = await getRegistration(t, regId)
    if (!head) throw fail.notFound('Sign-up')
    await t.query(`SELECT 1 FROM events WHERE id = $1 FOR UPDATE`, [head.eventId])
    const orderId = (await maybeOne<{ orderId: string | null }>(t, `SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1`, [regId]))?.orderId ?? null
    if (orderId) await t.query(`SELECT 1 FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE`, [orderId])
    else await t.query(`SELECT 1 FROM event_registrations WHERE id = $1 FOR UPDATE`, [regId])
    const reg = await getRegistration(t, regId)
    if (!reg) throw fail.notFound('Sign-up')
    if (reg.status !== 'confirmed' || (reg.paymentStatus !== 'due' && reg.paymentStatus !== 'failed')) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
    const takesCards = await maybeOne<{ ok: boolean; card: boolean }>(t,
      `SELECT pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AS ok, 'card' = ANY(e.pay_methods) AS card
       FROM providers pr JOIN events e ON e.id = $2 WHERE pr.id = $1`, [reg.providerId, reg.eventId])
    if (!takesCards?.card) throw fail.badRequest('This doesn’t take cards. Pay the organizer another way.', { reason: 'method_not_accepted', method: 'card' })
    if (!takesCards.ok) throw fail.conflict('The organizer doesn’t take cards. Pay them another way.', { reason: 'coach_cannot_take_cards' })
    const amount = reg.balanceDueCents ?? reg.priceCents
    if (sentClaimOf(reg) || (orderId && (await orderHasOpenClaim(t, 'event_registrations', orderId)))) {
      throw fail.conflict(CLAIMS_COPY.waitingConfirm.replaceAll('{coach}', await organizerFirstName(t, reg.eventId)), { reason: 'claim_pending' })
    }
    let pending = await maybeOne<{ id: string }>(t,
      `SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout' AND amount_cents = $2 ORDER BY created_at DESC, id DESC LIMIT 1`, [regId, amount])
    if (!pending) pending = { id: await createCheckoutPayment(t, { providerId: reg.providerId, payerUserId: reg.bookedByUserId, purpose: 'event', amountCents: amount, registrationId: regId, processingFeeCents: cardFeeNow(amount) }) }
    return pending.id
  })
  return open(db, regId, pendingId, null)
}

export async function registrationOrderCheckoutUrl(db: Db, orderId: string): Promise<string> {
  const stale: string[] = []
  const { live, ids } = await tx(async (t) => {
    await t.query(`SELECT 1 FROM events WHERE id IN (SELECT event_id FROM event_registrations WHERE order_id = $1) FOR UPDATE`, [orderId])
    const regs = await t.query<{ id: string }>(`SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE`, [orderId])
    const found = (await Promise.all(regs.map((r) => getRegistration(t, r.id)))).filter((r) => r && ['held', 'offered'].includes(r.status) && r.paymentStatus === 'due').map((r) => r!)
    if (!found.length) throw fail.conflict('These spots can no longer be paid.', { reason: 'not_payable' })
    const shares = async () => new Map((await t.query<{ id: string; fee: number | null }>(
      `SELECT id, fee_share_cents AS fee FROM event_registrations WHERE id = ANY($1)`, [found.map((r) => r.id)])).map((r) => [r.id, r.fee ?? 0]))
    const before = await shares()
    const kept = await reuseGroup(t, orderId, found.map((r) => ({ id: r.id, amountCents: r.priceCents, feeCents: before.get(r.id) ?? 0 })), 'registration_id')
    if (kept) return { live: found, ids: kept }
    stale.push(...await cancelOrderCheckouts(t, orderId))
    await reshareOrder(t, orderId)
    const after = await shares()
    const out: string[] = []
    for (const r of found) {
      out.push(await createCheckoutPayment(t, {
        providerId: r.providerId, payerUserId: r.bookedByUserId, purpose: 'event', amountCents: r.priceCents, registrationId: r.id, orderId, processingFeeCents: after.get(r.id) ?? 0,
      }))
    }
    return { live: found, ids: out }
  })
  if (stale.length) await expireCheckouts(stale)
  const event = (await getEventRow(db, live[0].eventId))!
  const row = await maybeOne<{ until: Date | null }>(db, `SELECT COALESCE(hold_expires_at, offer_expires_at) AS until FROM event_registrations WHERE id = $1`, [live[0].id])
  const deadline = (row?.until ?? new Date()).getTime()
  return openCheckout(db, ids[0], {
    description: `${event.title} · ${playersText(live.map((r) => r.playerName))}`,
    successUrl: returnUrl(`${registrationPath(live[0].id)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(`${registrationPath(live[0].id)}&checkout=cancelled`, 'cancelled'),
    expiresAt: new Date(Math.min(Date.now() + MAX_CHECKOUT_MS, Math.max(Date.now() + MIN_CHECKOUT_MS, deadline))),
    items: live.map((r, i) => ({ paymentId: ids[i], name: `${event.title} · ${r.playerName}` })),
  })
}

async function organizerFirstName(db: Db, eventId: string): Promise<string> {
  const name = (await getEventRow(db, eventId))?.creatorName ?? ''
  return name.trim().split(/\s+/)[0] || name
}

export async function registrationOrderBalanceUrl(db: Db, orderId: string): Promise<string> {
  const { ids, owing, event } = await tx(async (t) => {
    await t.query(`SELECT 1 FROM events WHERE id IN (SELECT event_id FROM event_registrations WHERE order_id = $1) FOR UPDATE`, [orderId])
    const regs = await t.query<{ id: string }>(`SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE`, [orderId])
    const owing: { reg: NonNullable<Awaited<ReturnType<typeof getRegistration>>>; cents: number }[] = []
    let claimedEvent: string | null = null
    for (const { id } of regs) {
      const reg = await getRegistration(t, id)
      const cents = reg && reg.status === 'confirmed' && ['due', 'failed'].includes(reg.paymentStatus) && !reg.sentAt ? reg.balanceDueCents ?? reg.priceCents : 0
      if (reg && cents > 0) owing.push({ reg, cents })
      else if (reg && reg.sentAt && reg.status === 'confirmed' && ['due', 'failed'].includes(reg.paymentStatus)) claimedEvent = reg.eventId
    }
    if (claimedEvent) throw fail.conflict(CLAIMS_COPY.waitingConfirm.replaceAll('{coach}', await organizerFirstName(t, claimedEvent)), { reason: 'claim_pending' })
    if (!owing.length) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
    const event = (await getEventRow(t, owing[0].reg.eventId))!
    const takesCards = await maybeOne<{ ok: boolean }>(t, `SELECT charges_enabled AND stripe_account_id IS NOT NULL AS ok FROM providers WHERE id = $1`, [event.creatorProviderId])
    if (!event.methods.includes('card') || !takesCards?.ok) throw fail.conflict('The organizer doesn’t take cards. Pay them another way.', { reason: 'coach_cannot_take_cards' })
    const shares = feeShares(owing.map((o) => o.cents))
    await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE registration_id = ANY($1) AND status = 'pending' AND mode = 'checkout'`, [owing.map((o) => o.reg.id)])
    const out: string[] = []
    for (const [i, o] of owing.entries()) {
      out.push(await createCheckoutPayment(t, { providerId: o.reg.providerId, payerUserId: o.reg.bookedByUserId, purpose: 'event', amountCents: o.cents, registrationId: o.reg.id, orderId, processingFeeCents: shares[i] }))
    }
    return { ids: out, owing, event }
  })
  return openCheckout(db, ids[0], {
    description: `${event.title} · ${playersText(owing.map((o) => o.reg.playerName))}`,
    successUrl: returnUrl(`${registrationPath(owing[0].reg.id)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(registrationPath(owing[0].reg.id), 'cancelled'),
    expiresAt: new Date(Date.now() + MAX_CHECKOUT_MS),
    items: owing.map((o, i) => ({ paymentId: ids[i], name: `${event.title} · ${o.reg.playerName}` })),
  })
}
