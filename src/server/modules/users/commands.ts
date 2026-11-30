import { z } from 'zod'
import { command } from '../../commands/define'
import { tx, updateRow, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { personName } from '../../schemas'
import { createProvider } from '../providers/profile'
import { deleteAccount, getAccount, loadActor, setEmail, type Actor } from './accounts'
import { addJunior, addJuniorInput, insertJunior, removeJunior } from './guardians'
import { ERROR_REASONS, JUNIOR_TIERS, TIERS, TIER_LABELS } from '@/lib/format'
import { requireManagedPlayer, getPlayer, levelInput, listFamily, playerUpdateInput, renamePlayer, resolveLevel, updatePlayer, type LevelInput } from './players'
import { sendCode, setPassword, signInWithPassword, signOutSession, refreshSession, startSignIn, verifyCode } from './auth'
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

const ALREADY_SET_UP = 'You’re already set up.'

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
    summary: 'Update your name, your optional email (never a way to sign in), or notification preferences.',
    access: 'user',
    mutates: true,
    input: z.object({
      displayName: personName.optional(),
      notifyEmail: z.boolean().optional(),
      notifySms: z.boolean().optional(),
      notifyPush: z.boolean().optional(),
      email: z.email('Enter a valid email.').max(200).nullable().optional(),
    }),
    run: async ({ actor, db }, input) => {
      await tx(async (t) => {
        await updateRow(t, 'users', actor.userId, { notify_email: input.notifyEmail, notify_sms: input.notifySms, notify_push: input.notifyPush })
        if (input.email !== undefined) await setEmail(t, actor.userId, input.email)
        if (input.displayName) await renamePlayer(t, actor.playerId, input.displayName)
      })
      return loadActor(db, actor.userId)
    },
  }),

  'onboarding.complete': command({
    summary: 'Finish sign-up on one page: your name, that you are 18 or older, and any of: you play (then a rating or level is required), you book for your kids (add each one, with a guardian tick per child), you coach, you offer paid hitting. Returns the kids just added and whether to go back to the link you came from or to set up your business.',
    access: 'user',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({
      displayName: personName,
      adult: z.boolean(),
      playsTennis: z.boolean(),
      level: levelInput.optional(),
      booksForKids: z.boolean().default(false),
      kids: z.array(addJuniorInput.omit({ guardianConsent: true }).extend({ guardianConsent: z.boolean() })).max(8).default([]),
      offersCoaching: z.boolean().default(false),
      offersHitting: z.boolean().default(false),
    }),
    run: async ({ actor, db, ip }, input) => {
      if (actor.onboarded) throw fail.conflict(ALREADY_SET_UP, { reason: 'already_onboarded' })
      if (!input.adult) throw fail.badRequest(ERROR_REASONS.not_adult, { reason: 'not_adult', field: 'adult' })
      if (!input.playsTennis && !input.booksForKids && !input.offersCoaching && !input.offersHitting) {
        throw fail.badRequest(ERROR_REASONS.nothing_picked, { reason: 'nothing_picked', field: 'picks' })
      }
      if (input.playsTennis && !input.level) throw fail.badRequest(ERROR_REASONS.rating_or_tier_missing, { reason: 'level_required', field: 'level' })
      const kids = input.booksForKids ? input.kids : []
      if (input.booksForKids && !kids.length) throw fail.badRequest(ERROR_REASONS.kids_required, { reason: 'kids_required', field: 'kids' })
      kids.forEach((kid, i) => {
        if (!kid.guardianConsent) throw fail.badRequest(ERROR_REASONS.guardian_consent_required, { reason: 'guardian_consent_required', field: `kids.${i}.guardianConsent` })
      })
      const added = await tx(async (t) => {
        const claimed = await t.query(`UPDATE users SET onboarded_at = now(), updated_at = now() WHERE id = $1 AND onboarded_at IS NULL RETURNING id`, [actor.userId])
        if (!claimed.length) throw fail.conflict(ALREADY_SET_UP, { reason: 'already_onboarded' })
        try {
          await saveOwnLevel(t, actor, input.playsTennis, input.level)
        } catch (error) {
          if (error instanceof AppError) throw fail.badRequest(error.message, { ...(error.details as object), field: 'level' })
          throw error
        }
        await t.query(`UPDATE users SET adult_confirmed_at = now(), display_name = $2, updated_at = now() WHERE id = $1`, [actor.userId, input.displayName])
        await renamePlayer(t, actor.playerId, input.displayName)
        const ids: { id: string; displayName: string }[] = []
        for (const [i, kid] of kids.entries()) {
          ids.push({ id: await insertJunior(t, { userId: actor.userId, displayName: input.displayName }, { ...kid, guardianConsent: true }, ip, `kids.${i}`), displayName: kid.displayName })
        }
        if (input.offersCoaching || input.offersHitting) {
          await createProvider(t, { ...actor, displayName: input.displayName, adultConfirmed: true }, input)
        }
        return ids
      })
      return {
        actor: (await loadActor(db, actor.userId))!,
        kids: added,
        next: input.offersCoaching || input.offersHitting ? 'business' as const : 'return' as const,
      }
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

  'auth.start': command({
    summary: 'Sign-in front door: enter a mobile number. If it has an account with a password, the next step is the password; otherwise a 6-digit code is texted (sign-up, or signing in to an account with no password yet).',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1, 'Enter your mobile number.').max(32) }),
    run: ({ db, ip }, { phone }) => startSignIn(db, phone, ip),
  }),

  'auth.sendCode': command({
    summary: 'Text a 6-digit code to sign in without the password (“Text me a code instead”) or to reset a forgotten password. The code lasts 10 minutes; ask again after 30 seconds.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1, 'Enter your mobile number.').max(32), purpose: z.enum(['signIn', 'resetPassword']) }),
    run: ({ db, ip }, { phone, purpose }) => sendCode(db, phone, purpose, ip),
  }),

  'auth.verifyCode': command({
    summary: 'Enter the texted code. Signs you in and returns the session and the next step: set a password (after sign-up or a reset), finish setup, or done.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1).max(32), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') }),
    run: async ({ db, client, userAgent }, { phone, code }) => {
      const done = await verifyCode(db, phone, code, { client, userAgent })
      return { session: done.session, next: done.next }
    },
  }),

  'auth.signIn': command({
    summary: 'Sign in with your mobile number and password. Returns the session and the next step.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1).max(32), password: z.string().min(1, 'Enter your password.').max(200) }),
    run: async ({ db, ip, client, userAgent }, { phone, password }) => {
      const done = await signInWithPassword(db, phone, password, ip, { client, userAgent })
      return { session: done.session, next: done.next }
    },
  }),

  'auth.refresh': command({
    summary: 'Swap a refresh token for a new session.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ refreshToken: z.string().min(1).max(4000) }),
    run: ({ db }, { refreshToken }) => refreshSession(db, refreshToken),
  }),

  'auth.signOut': command({
    summary: 'Sign out of this device.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ token: z.string().max(4000).nullish() }),
    run: async ({ db, token: bearer }, { token }) => {
      await signOutSession(db, token || bearer || null)
      return { ok: true }
    },
  }),

  'account.setPassword': command({
    summary: 'Set or change your password (at least 8 characters). Changing a password you already have needs currentPassword, except right after a reset code. This device stays signed in; others are signed out. Returns the next step.',
    access: 'user',
    verifiedPhone: 'exempt',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ password: z.string().max(200), currentPassword: z.string().max(200).nullish() }),
    run: async ({ actor, db, token }, { password, currentPassword }) => ({ next: (await setPassword(db, actor, password, token ?? null, currentPassword)).next }),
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
