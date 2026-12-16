import { z } from 'zod'
import { formatMoney } from '@/lib/format'
import { PAY_METHODS, type PayMethod } from '@/lib/pay-methods'
import { command } from '../../commands/define'
import { returnUrl } from '../../return-url'
import { profileSlug } from '../../schemas'
import { maybeOne, tx } from '../../db'
import { fail } from '../../errors'
import { providerUserId, pairBlockState, requirePairBookable, providerDisplayName } from '../clients/blocks'
import { reportV3Enabled } from '../app/commands'
import { suggestedMethod } from '../bookings/invite-texts'
import { createCheckoutPayment, openCheckout } from '../payments/core'
import { getPayHow, payOptionsFor } from '../payments/payhow'
import { requirePublicProvider } from '../providers/profile'
import { activatePurchase, cancelPurchase, createPurchase, deletePackage, getPackage, getPurchase, listPackages, listPurchases, lockPackageForSale, packageInput, savePackage } from './packages'
import { enqueue } from '../notifications/outbox'

export const packageCommands = {
  'packages.list': command({
    summary: 'List your packages (prepaid credit bundles).',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listPackages(db, actor.providerId),
  }),

  'packages.save': command({
    summary: 'Create or edit a package, e.g. “10 privates for $800, valid 6 months”.',
    access: 'provider',
    mutates: true,
    input: packageInput,
    run: ({ actor, db }, input) => savePackage(db, actor.providerId, input),
  }),

  'packages.public': command({
    summary: 'Packages a coach offers, by profile link.',
    access: 'public',
    mutates: false,
    input: z.object({ slug: profileSlug }),
    run: async ({ actor, db }, { slug }) => {
      const provider = await requirePublicProvider(db, slug)
      // Per-row viewer state (always present so strict clients never see a
      // missing key; signed-out reads 'none'). Old builds ignore the key.
      const blocked = actor
        ? await pairBlockState(db, actor.userId, await providerUserId(db, provider.id))
        : 'none' as const
      return (await listPackages(db, provider.id, { activeOnly: true })).map((pkg) => ({ ...pkg, blocked }))
    },
  }),

  'packages.delete': command({
    summary: 'Delete a pack: it goes off sale and disappears from the pack lists; buyers keep their credits.',
    access: 'provider',
    mutates: true,
    input: z.object({ packageId: z.string() }),
    run: ({ actor, db }, { packageId }) => deletePackage(db, actor.providerId, packageId),
  }),

  'packages.quote': command({
    summary: 'A pack with its pay options, the suggested method and the coach’s pay details, for the shared Pay sheet.',
    access: 'user',
    mutates: false,
    assistant: false,
    input: z.object({ packageId: z.string() }),
    run: async ({ actor, db }, { packageId }) => {
      const pkg = await getPackage(db, packageId)
      if (!pkg || !pkg.active || pkg.deletedAt) throw fail.notFound('Package')
      const how = await getPayHow(db, pkg.providerId)
      const methods = how.methodChoices.filter((c) => c.allowed).map((c) => c.value)
      const takesCards = how.methodChoices.some((c) => c.value === 'card' && c.allowed)
      return {
        package: { id: pkg.id, name: pkg.name, credits: pkg.credits, priceCents: pkg.priceCents, durationMinutes: pkg.durationMinutes, kinds: pkg.kinds, validDays: pkg.validDays },
        payOptions: payOptionsFor({ priceCents: pkg.priceCents, methods, takesCards }),
        suggestedMethod: await suggestedMethod(db, { userId: actor.userId, providerId: pkg.providerId }, methods),
        payHow: how,
      }
    },
  }),

  'packages.buy': command({
    summary: 'Buy a package with a pay method: card returns hosted checkout, anything else records the order with that method and waits for the coach to confirm (credits stay locked until then).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ packageId: z.string(), method: z.enum(PAY_METHODS).nullish() }),
    run: async ({ actor, db }, { packageId, method }) => {
      const payMethod = (method ?? 'card') as PayMethod
      const sold = await tx(async (t) => {
        const pkg = await lockPackageForSale(t, packageId)
        if (!pkg || !pkg.active || pkg.deletedAt) throw fail.notFound('Package')
        if (reportV3Enabled()) await requirePairBookable(t, actor.userId, await providerUserId(t, pkg.providerId), await providerDisplayName(t, pkg.providerId))
        if (payMethod !== 'card') {
          const how = await getPayHow(t, pkg.providerId)
          if (!how.methodChoices.some((c) => c.value === payMethod && c.allowed)) {
            throw fail.badRequest('That way to pay isn’t offered here.', { reason: 'method_not_accepted' })
          }
        }
        const purchaseId = await createPurchase(t, pkg, actor.userId)
        await t.query(`UPDATE package_purchases SET pay_method = $2 WHERE id = $1`, [purchaseId, payMethod])
        if (payMethod !== 'card') {
          return { pkg, paymentId: null as string | null, purchaseId }
        }
        const paymentId = await createCheckoutPayment(t, { providerId: pkg.providerId, payerUserId: actor.userId, purpose: 'package', amountCents: pkg.priceCents, packagePurchaseId: purchaseId })
        return { pkg, paymentId, purchaseId }
      })
      if (sold.paymentId === null) {
        const [coach] = await db.query<{ name: string }>(
          `SELECT u.display_name AS name FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1`, [sold.pkg.providerId])
        const first = (coach?.name ?? 'Your coach').trim().split(/\s+/)[0] || 'Your coach'
        const message = payMethod === 'cash'
          ? `Pay ${first} at your next session.`
          : `Thanks. ${first} is told you sent ${formatMoney(sold.pkg.priceCents)}.`
        return { purchase: { id: sold.purchaseId }, checkoutUrl: null, message }
      }
      const url = await openCheckout(db, sold.paymentId, {
        description: `${sold.pkg.name} (${sold.pkg.credits} credits)`, successUrl: returnUrl('/today?package=1', 'paid'), cancelUrl: returnUrl('/today', 'cancelled'),
        expiresAt: new Date(Date.now() + 60 * 60_000),
      })
      return { purchase: { id: sold.purchaseId }, checkoutUrl: url }
    },
  }),

  'packages.markPaid': command({
    summary: 'Got it: confirm a pack paid outside the app and unlock its credits.',
    access: 'provider',
    mutates: true,
    input: z.object({ purchaseId: z.string() }),
    run: async ({ actor, db }, { purchaseId }) => {
      const purchase = await tx(async (t) => {
        const row = await getPurchase(t, purchaseId)
        if (!row || row.providerId !== actor.providerId) throw fail.notFound('Purchase')
        if (row.status !== 'pending') throw fail.conflict('This purchase is already settled.', { reason: 'nothing_owed' })
        if (!row.payMethod || row.payMethod === 'card') throw fail.conflict('Card packs unlock through checkout.', { reason: 'card_purchase' })
        await activatePurchase(t, purchaseId)
        const first = (row.providerName ?? '').trim().split(/\s+/)[0] || row.providerName
        await enqueue(t, {
          userId: row.ownerUserId, kind: 'payment.received', title: `Pack confirmed: ${row.name}`, link: '/money',
          dedupeKey: `pack.got:${purchaseId}`,
          body: `${first} confirmed your ${row.name} — ${row.creditsTotal} lesson${row.creditsTotal === 1 ? '' : 's'} unlocked.`,
        })
        return (await getPurchase(t, purchaseId))!
      })
      return { purchase }
    },
  }),

  'packages.markNotReceived': command({
    summary: 'Not received: cancel a pack paid outside the app and tell the player.',
    access: 'provider',
    mutates: true,
    input: z.object({ purchaseId: z.string() }),
    run: async ({ actor, db }, { purchaseId }) => {
      const purchase = await tx(async (t) => {
        const row = await getPurchase(t, purchaseId)
        if (!row || row.providerId !== actor.providerId) throw fail.notFound('Purchase')
        if (row.status !== 'pending') throw fail.conflict('This purchase is already settled.', { reason: 'nothing_owed' })
        if (!row.payMethod || row.payMethod === 'card') throw fail.conflict('Card packs unlock through checkout.', { reason: 'card_purchase' })
        await cancelPurchase(t, purchaseId)
        const first = (row.providerName ?? '').trim().split(/\s+/)[0] || row.providerName
        await enqueue(t, {
          userId: row.ownerUserId, kind: 'payment.canceled', title: `Pack purchase canceled: ${row.name}`, link: '/money',
          dedupeKey: `pack.not:${purchaseId}`,
          body: `${first} says your ${formatMoney(row.priceCents)} never arrived, so the purchase was canceled. If you did send it, message ${first}.`,
        })
        return (await getPurchase(t, purchaseId))!
      })
      return { purchase }
    },
  }),

  'credits.mine': command({
    summary: 'Your package credits with each coach.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listPurchases(db, { ownerUserId: actor.userId }),
  }),

  'credits.sold': command({
    summary: 'Packages the people you coach bought, and credits remaining.',
    access: 'provider',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listPurchases(db, { providerId: actor.providerId }),
  }),
}
