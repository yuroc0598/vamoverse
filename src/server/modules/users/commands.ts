import { z } from 'zod'
import { command } from '../../commands/define'
import { tx, updateRow, type Db } from '../../db'
import { fail } from '../../errors'
import { personName } from '../../schemas'
import { createProvider } from '../providers/profile'
import { deleteAccount, getAccount, loadActor, type Actor } from './accounts'
import { addJunior, addJuniorInput, removeJunior } from './guardians'
import { JUNIOR_TIERS, TIERS, TIER_LABELS } from '@/lib/format'
import { requireManagedPlayer, getPlayer, levelInput, listFamily, playerUpdateInput, renamePlayer, resolveLevel, updatePlayer, type LevelInput } from './players'
import { sendPhoneCode, setTexts, verifyPhone } from './phone'
import { formatPhone } from '@/lib/phone'

async function saveOwnLevel(t: Db, actor: Actor, playsTennis: boolean, level: LevelInput | undefined): Promise<void> {
  if (playsTennis) {
    const own = (await getPlayer(t, actor.playerId))!
    const next = resolveLevel(own, level ?? {}, { junior: false, required: true })
    await updateRow(t, 'players', own.id, {
      utr_singles: next.utrSingles, utr_doubles: next.utrDoubles, ntrp: next.ntrp, wtn: next.wtn, utr_profile_id: next.utrProfileId, tier: next.tier,
    })
  }
  await t.query(`UPDATE users SET plays_tennis = $2 WHERE id = $1`, [actor.userId, playsTennis])
}

export const userCommands = {
  'account.me': command({
    summary: 'Get the signed-in account (user, own player profile, provider profile).',
    access: 'public',
    mutates: false,
    input: z.object({}),
    run: async ({ actor }) => actor && { ...actor, phoneText: formatPhone(actor.phone) },
  }),

  'account.get': command({
    summary: 'Get your account details and notification preferences.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => getAccount(db, actor.userId),
  }),

  'account.update': command({
    summary: 'Update your name or notification preferences.',
    access: 'user',
    mutates: true,
    input: z.object({
      displayName: personName.optional(),
      notifyEmail: z.boolean().optional(),
      notifySms: z.boolean().optional(),
      notifyPush: z.boolean().optional(),
    }),
    run: async ({ actor, db }, input) => {
      await tx(async (t) => {
        await updateRow(t, 'users', actor.userId, { notify_email: input.notifyEmail, notify_sms: input.notifySms, notify_push: input.notifyPush })
        if (input.notifySms !== undefined) await t.query(`UPDATE users SET sms_asked_at = COALESCE(sms_asked_at, now()) WHERE id = $1`, [actor.userId])
        if (input.displayName) await renamePlayer(t, actor.playerId, input.displayName)
      })
      return loadActor(db, actor.userId)
    },
  }),

  'onboarding.complete': command({
    summary: 'Finish sign-up: confirm you are an adult, say whether you coach or hit, whether you play (then your rating or level is required), and whether we may text you.',
    access: 'user',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({
      displayName: personName,
      adult: z.literal(true, { error: 'You must be 18 or older. A parent or guardian can add juniors.' }),
      offersCoaching: z.boolean().default(false),
      offersHitting: z.boolean().default(false),
      notifySms: z.boolean().optional(),
      playsTennis: z.boolean().default(true),
      level: levelInput.optional(),
    }),
    run: async ({ actor, db }, input) => {
      await tx(async (t) => {
        await saveOwnLevel(t, actor, input.playsTennis, input.level)
        await updateRow(t, 'users', actor.userId, {
          adult_confirmed_at: new Date(), onboarded_at: new Date(),
        })
        if (input.notifySms !== undefined) await setTexts(t, actor.userId, input.notifySms)
        await renamePlayer(t, actor.playerId, input.displayName)
        if (input.offersCoaching || input.offersHitting) {
          await createProvider(t, { ...actor, displayName: input.displayName, adultConfirmed: true }, input)
        }
      })
      return loadActor(db, actor.userId)
    },
  }),

  'family.list': command({
    summary: 'List your player profile and the juniors you manage.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => listFamily(db, actor),
  }),

  'profile.tierOptions': command({
    summary: 'The levels (tiers) a player without a rating can pick. Red, orange and green ball are for juniors only.',
    access: 'public',
    mutates: false,
    input: z.object({ playerId: z.string().optional(), junior: z.boolean().optional() }),
    run: async ({ actor, db }, { playerId, junior }) => {
      let forJunior = junior ?? false
      if (playerId) {
        if (!actor) throw fail.unauthorized()
        forJunior = (await requireManagedPlayer(db, actor, playerId)).guardianUserId !== null
      }
      return { tiers: TIERS.filter((t) => forJunior || !JUNIOR_TIERS.includes(t)).map((value) => ({ value, label: TIER_LABELS[value], juniorsOnly: JUNIOR_TIERS.includes(value) })) }
    },
  }),

  'players.update': command({
    summary: 'Update a player profile you manage (name, gender, ratings, UTR profile id).',
    access: 'user',
    mutates: true,
    input: playerUpdateInput,
    run: ({ actor, db }, input) => updatePlayer(db, actor, input),
  }),

  'family.addJunior': command({
    summary: 'Add a junior you are the parent or guardian of, with signed consent.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: addJuniorInput,
    run: ({ actor, db, ip }, input) => addJunior(db, actor, input, ip),
  }),

  'family.removeJunior': command({
    summary: 'Remove a junior you manage and delete their data.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ playerId: z.string() }),
    run: async ({ actor, db }, { playerId }) => {
      if (playerId === actor.playerId) throw fail.badRequest('You cannot remove your own profile.')
      await removeJunior(db, actor, playerId)
      return { removed: true }
    },
  }),

  'account.sendPhoneCode': command({
    summary: 'Text a 6-digit code to verify your mobile number (required for every account). Returns when it expires and when you can ask for another.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1, 'Enter your mobile number.').max(32) }),
    run: ({ actor, db, ip }, { phone }) => sendPhoneCode(db, actor, phone, ip),
  }),

  'account.verifyPhone': command({
    summary: 'Confirm the code texted to your mobile number. It becomes your verified number (replacing any earlier one).',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1).max(32), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') }),
    run: ({ actor, db }, { phone, code }) => verifyPhone(db, actor, phone, code),
  }),

  'account.setTexts': command({
    summary: 'Answer “Can we text you about your bookings?” (texts are off unless you say yes).',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ notifySms: z.boolean() }),
    run: async ({ actor, db }, { notifySms }) => {
      await setTexts(db, actor.userId, notifySms)
      return loadActor(db, actor.userId)
    },
  }),

  'account.setLevel': command({
    summary: 'Answer the level step: your rating(s) or a level (tier), or that you don’t play (only if you’ve never booked as a player).',
    access: 'user',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ playsTennis: z.boolean(), level: levelInput.optional() }),
    run: async ({ actor, db }, { playsTennis, level }) => {
      if (!playsTennis && !actor.canSkipLevel) {
        throw fail.badRequest('You’ve booked as a player before, so add your rating or level.', { reason: 'cannot_skip_level' })
      }
      await tx((t) => saveOwnLevel(t, actor, playsTennis, level))
      return loadActor(db, actor.userId)
    },
  }),

  'account.delete': command({
    summary: 'Permanently delete your account and your juniors’ data.',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ confirm: z.literal('DELETE', { error: 'Type DELETE to confirm' }) }),
    run: async ({ actor, db }) => {
      await deleteAccount(db, actor)
      return { deleted: true }
    },
  }),
}
