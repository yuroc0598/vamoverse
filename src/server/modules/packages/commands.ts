import { z } from 'zod'
import { PAY_METHODS, type PayMethod } from '@/lib/pay-methods'
import { formatMoney } from '@/lib/format'
import { command } from '../../commands/define'
import { returnUrl } from '../../return-url'
import { profileSlug } from '../../schemas'
import { maybeOne, tx } from '../../db'
import { fail } from '../../errors'
import { requirePairNotBlocked, providerUserId } from '../clients/blocks'
import { reportV3Enabled } from '../app/commands'
import { suggestedMethod } from '../bookings/invite-texts'
import { createCheckoutPayment, openCheckout } from '../payments/core'
import { getPayHow, payOptionsFor } from '../payments/payhow'
import { requirePublicProvider } from '../providers/profile'
import { activatePurchase, createPurchase, deletePackage, getPackage, listPackages, listPurchases, lockPackageForSale, packageInput, savePackage } from './packages'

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
    run: async ({ db }, { slug }) => listPackages(db, (await requirePublicProvider(db, slug)).id, { activeOnly: true }),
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
    summary: 'Buy a package with a pay method: card returns hosted checkout, anything else records the order with that method and activates the pack.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ packageId: z.string(), method: z.enum(PAY_METHODS).nullish() }),
    run: async ({ actor, db }, { packageId, method }) => {
      const payMethod = (method ?? 'card') as PayMethod
      const sold = await tx(async (t) => {
        const pkg = await lockPackageForSale(t, packageId)
        if (!pkg || !pkg.active || pkg.deletedAt) throw fail.notFound('Package')
        if (reportV3Enabled()) await requirePairNotBlocked(t, actor.userId, await providerUserId(t, pkg.providerId))
        if (payMethod !== 'card') {
          const how = await getPayHow(t, pkg.providerId)
          if (!how.methodChoices.some((c) => c.value === payMethod && c.allowed)) {
            throw fail.badRequest('That way to pay isn’t offered here.', { reason: 'method_not_accepted' })
          }
        }
        const purchaseId = await createPurchase(t, pkg, actor.userId)
        await t.query(`UPDATE package_purchases SET pay_method = $2 WHERE id = $1`, [purchaseId, payMethod])
        if (payMethod !== 'card') {
          await activatePurchase(t, purchaseId)
          return { pkg, paymentId: null as string | null, purchaseId }
        }
        const paymentId = await createCheckoutPayment(t, { providerId: pkg.providerId, payerUserId: actor.userId, purpose: 'package', amountCents: pkg.priceCents, packagePurchaseId: purchaseId })
        return { pkg, paymentId, purchaseId }
      })
      if (sold.paymentId === null) {
        const [coach] = await db.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = $1`, [sold.pkg.providerId])
        const first = (coach?.name ?? 'Your coach').trim().split(/\s+/)[0] || 'Your coach'
        const amount = formatMoney(sold.pkg.priceCents)
        const message = payMethod === 'cash'
          ? `Done. Pay ${first} ${amount} at the court.`
          : `Thanks. ${first} is told you sent ${amount}.`
        return { purchase: { id: sold.purchaseId }, checkoutUrl: null, message }
      }
      const url = await openCheckout(db, sold.paymentId, {
        description: `${sold.pkg.name} (${sold.pkg.credits} credits)`, successUrl: returnUrl('/today?package=1', 'paid'), cancelUrl: returnUrl('/today', 'cancelled'),
        expiresAt: new Date(Date.now() + 60 * 60_000),
      })
      return { purchase: { id: sold.purchaseId }, checkoutUrl: url }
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
