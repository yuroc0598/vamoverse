import { z } from 'zod'
import { command } from '../../commands/define'
import { privacyEnabled } from '../app/commands'
import { maybeOne, tx, updateRow, type Db } from '../../db'

function requirePrivacy(): void {
  if (!privacyEnabled()) throw fail.forbidden('Privacy switches are not on yet.', { reason: 'privacy_off' })
}
import { AppError, fail } from '../../errors'
import { personName } from '../../schemas'
import { createProvider } from '../providers/profile'
import { deleteAccount, getAccount, loadActor, normalizeAboutMe, setEmail, setShowNameInNewGroups, type Actor } from './accounts'
import { addJunior, addJuniorInput, insertJunior, juniorInterests, removeJunior } from './guardians'
import { ERROR_REASONS, JUNIOR_TIERS, ME_TABS_COPY, TIERS, TIER_LABELS } from '@/lib/format'
import { requireManagedPlayer, getPlayer, levelInput, listFamily, playerUpdateInput, renamePlayer, resolveLevel, updatePlayer, type LevelInput } from './players'
import { mintSignOutProof, redeemSignOutProof } from '../../auth/sign-out-proofs'
import { chatBoundaryMatches } from '../../auth/chat-boundary'
import { deviceToken, registrationOf } from '../devices/devices'
import { completeReset, completeSignUp, sendCode, sendIntentCode, setPassword, signInWithPassword, signOutSession, refreshSession, startSignIn, verifyCode, verifyIntentCode } from './auth'
import { formatPhone } from '@/lib/phone'
import { appLayout } from './tabs'
import { fixtureBusinessNow } from '../../business-clock'
import { claimUsername, setUsername, suggestUsername, usernameInput } from './usernames'
import { mePage } from './me'
import { validTimeZone } from '../calendar/list'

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

const privacyLevel = z.enum(['everyone', 'connections', 'none'])
type PrivacyLevel = z.output<typeof privacyLevel>

const PRIVACY_COLS = { findByName: 'name_searchable', findByUsername: 'find_by_username', findByPhone: 'find_by_phone', findByEmail: 'find_by_email' } as const

async function isJunior(db: Db, userId: string): Promise<boolean> {
  // Juniors hold guardian-linked player rows, never user accounts; a login
  // without adult confirmation is treated as a minor here.
  return Boolean(await maybeOne(db,
    `SELECT 1 FROM users WHERE id = $1 AND adult_confirmed_at IS NULL`, [userId]))
}

async function readPrivacy(db: Db, userId: string) {
  const [row] = await db.query<{ findByName: PrivacyLevel; findByUsername: PrivacyLevel; findByPhone: PrivacyLevel; findByEmail: PrivacyLevel }>(
    `SELECT name_searchable AS "findByName", find_by_username AS "findByUsername", find_by_phone AS "findByPhone", find_by_email AS "findByEmail" FROM users WHERE id = $1`, [userId])
  if (!row) throw fail.notFound('Account')
  const kids = await db.query<{ name: string }>(
    `SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY display_name, id`, [userId])
  return { ...row, hasJunior: kids.length > 0, juniorNames: kids.map((k) => k.name) }
}

export const userCommands = {
  'account.me': command({
    summary: 'Get the signed-in account (user, own player profile, provider profile).',
    access: 'public',
    mutates: false,
    input: z.object({}),
    run: async ({ actor, db }) => actor && { ...actor, phoneText: formatPhone(actor.phone), ...(await appLayout(db, actor, fixtureBusinessNow())) },
  }),

  'me.get': command({
    summary: 'The Me page, ready to show: five groups in order (You, Family, Money, Coaching, Settings), each with its rows, wording and the page to open.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => mePage(db, actor),
  }),

  'account.get': command({
    summary: 'Get your account details and notification preferences, including your About me intro (aboutMe, null when empty).',
    access: 'user',
    verifiedPhone: 'exempt',
    mutates: false,
    chatBoundary: 'web-session-if-sent',
    input: z.object({ chatBoundary: z.unknown().optional() }),
    run: ({ actor, db }) => getAccount(db, actor.userId),
  }),

  'account.update': command({
    summary: 'Update your name, your @username (unique, any letter case), your optional email (never a way to sign in), notification preferences, your optional city, your optional About me intro (aboutMe: up to 500 characters, line breaks kept, empty or null clears it; shown on your own public profile; refused with about_me_too_long or about_me_invalid), whether new group chats you join start by showing your name and photo (off by default; groups you are already in and groups you join through your kids are never changed), or who can find you in Find → Players: everyone, connections (only people you’re connected to) or none (nobody; your connections, chats and bookings keep working). Everyone starts at everyone.',
    access: 'user',
    mutates: true,
    chatBoundary: 'web-session-if-sent',
    input: z.object({
      chatBoundary: z.unknown().optional(),
      displayName: personName.optional(),
      username: usernameInput.optional(),
      notifyEmail: z.boolean().optional(),
      notifySms: z.boolean().optional(),
      notifyPush: z.boolean().optional(),
      email: z.email('Enter a valid email.').max(200).nullable().optional(),
      timezone: z.string().max(64).refine((tz) => validTimeZone(tz) !== null, ME_TABS_COPY.badTimeZone).nullable().optional(),
      findVisibility: z.enum(['everyone', 'connections', 'none']).optional(),
      showNameInNewGroups: z.boolean().optional(),
      city: z.string().trim().max(80).transform((v) => v || null).nullable().optional(),
      aboutMe: z.string().max(10_000).nullable().optional(),
    }),
    run: async ({ actor, db, authKind, authSessionKey }, input) => {
      const aboutMe = input.aboutMe === undefined ? undefined : normalizeAboutMe(input.aboutMe)
      if (input.showNameInNewGroups !== undefined && authKind === 'web' && !(authSessionKey && chatBoundaryMatches(authSessionKey, input.chatBoundary))) {
        throw fail.unauthorized(ERROR_REASONS.session_expired, { reason: 'session_changed' })
      }
      await tx(async (t) => {
        if (input.email !== undefined) await setEmail(t, actor.userId, input.email)
        if (input.notifyEmail && !(await maybeOne<{ email: string | null }>(t, `SELECT email FROM users WHERE id = $1`, [actor.userId]))?.email) {
          throw fail.badRequest(ME_TABS_COPY.emailRequired, { reason: 'email_required', field: 'email' })
        }
        await updateRow(t, 'users', actor.userId, { notify_email: input.notifyEmail, notify_sms: input.notifySms, notify_push: input.notifyPush, timezone: input.timezone, find_visibility: input.findVisibility, ...(input.findVisibility !== undefined ? { name_searchable: input.findVisibility, find_by_username: input.findVisibility, find_by_phone: input.findVisibility, find_by_email: input.findVisibility } : {}), city: input.city, about_me: aboutMe })
        if (input.showNameInNewGroups !== undefined) await setShowNameInNewGroups(t, actor, input.showNameInNewGroups)
        if (input.username) await setUsername(t, actor.userId, input.username)
        if (input.displayName) await renamePlayer(t, actor.playerId, input.displayName)
      })
      return loadActor(db, actor.userId)
    },
  }),

  'me.privacy.get': command({
    summary: 'Who can find you: per-channel switches (name, phone, email). Only you can see this.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => {
      requirePrivacy()
      return readPrivacy(db, actor.userId)
    },
  }),

  'me.privacy.set': command({
    summary: 'Set who can find you per channel. Juniors cap at connections (a guardian never widens to everyone).',
    access: 'user',
    mutates: true,
    input: z.object({ findByName: privacyLevel.optional(), findByUsername: privacyLevel.optional(), findByPhone: privacyLevel.optional(), findByEmail: privacyLevel.optional() }),
    run: async ({ actor, db }, input) => {
      requirePrivacy()
      const patch: Record<string, PrivacyLevel> = {}
      for (const [key, col] of Object.entries(PRIVACY_COLS)) {
        const v = input[key as keyof typeof input]
        if (v !== undefined) patch[col] = v
      }
      if (!Object.keys(patch).length) return readPrivacy(db, actor.userId)
      if (Object.values(patch).includes('everyone') && await isJunior(db, actor.userId)) {
        throw fail.forbidden('Juniors can be found by connections at most.', { reason: 'junior_cap' })
      }
      await updateRow(db, 'users', actor.userId, patch)
      return readPrivacy(db, actor.userId)
    },
  }),

  'account.suggestUsername': command({    summary: 'A free @username made from a name, to pre-fill sign-up or Me. Kids have no username.',
    access: 'user',
    levelGate: 'exempt',
    mutates: false,
    assistant: false,
    input: z.object({ name: personName }),
    run: async ({ actor, db }, { name }) => ({ username: await suggestUsername(db, name, actor.userId) }),
  }),

  'onboarding.complete': command({
    summary: 'Finish sign-up on one page: your name, your @username (left out, one is made from your name), that you are 18 or older, and any of: you play (then a rating or level is required), you book for your kids (add each one, with a guardian tick per child), you coach, you offer paid hitting. Returns the kids just added and whether to go back to the link you came from or to set up your business.',
    access: 'user',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({
      displayName: personName,
      username: usernameInput.optional(),
      adult: z.boolean(),
      playsTennis: z.boolean(),
      level: levelInput.optional(),
      goals: z.array(z.enum(['Compete in tournaments', 'Join a team', 'Get fit', 'Meet people to play with'])).max(4).default([]),
      city: z.string().trim().max(80).transform((v) => v || null).nullable().optional(),
      booksForKids: z.boolean().default(false),
      kids: z.array(addJuniorInput.omit({ guardianConsent: true }).extend({ guardianConsent: z.boolean(), interests: z.array(juniorInterests).max(6).default([]) })).max(8).default([]),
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
      if (input.goals.length && !input.playsTennis) throw fail.badRequest('Pick “I play” to add goals.', { reason: 'goals_require_plays', field: 'goals' })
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
        await t.query(`UPDATE users SET adult_confirmed_at = now(), display_name = $2, goals = $3, city = COALESCE($4, city), updated_at = now() WHERE id = $1`, [actor.userId, input.displayName, input.goals, input.city ?? null])
        await renamePlayer(t, actor.playerId, input.displayName)
        if (input.username) await setUsername(t, actor.userId, input.username)
        else await claimUsername(t, actor.userId, input.displayName)
        const ids: { id: string; displayName: string }[] = []
        for (const [i, kid] of kids.entries()) {
          ids.push({ id: await insertJunior(t, { userId: actor.userId, displayName: input.displayName }, { ...kid, guardianConsent: true }, ip, `kids.${i}`), displayName: kid.displayName ?? kid.name ?? '' })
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
    summary: 'Remove a kid you manage. Refused while they have lessons or camps coming up that you booked or signed up for (reason kid_has_upcoming, with the count; a coach’s invite you haven’t answered doesn’t count and is declined quietly), or while a lesson that just ended is still settling its payment (reason kid_payments_settling). family.list gives each row upcomingCount and settling, so the app can say so before asking. They leave your family and can’t be booked again; their photo is deleted; their coaches keep their past lessons, notes and progress.',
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

  'auth.sendIntentCode': command({
    summary: 'Text a 6-digit code for one purpose: signUp (create an account), signIn (a one-time sign-in to an existing account) or resetPassword (set a new password). The answer is the same for every number, so it never says whether an account exists; a text is sent only when the purpose fits. The code lasts 10 minutes; ask again after 30 seconds.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1, 'Enter your mobile number.').max(32), intent: z.enum(['signUp', 'signIn', 'resetPassword']) }),
    run: ({ db, ip }, { phone, intent }) => sendIntentCode(db, phone, intent, ip),
  }),

  'auth.verifyIntentCode': command({
    summary: 'Enter the code for the same purpose it was sent for. signIn returns the session and next step; resetPassword returns the restricted reset session (next setPassword); signUp returns a short-lived completionToken only, with no account or session until auth.completeSignUp. A code sent for another purpose answers no_code.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().trim().min(1).max(32), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.'), intent: z.enum(['signUp', 'signIn', 'resetPassword']) }),
    run: async ({ db, client, userAgent }, { phone, code, intent }) => {
      const done = await verifyIntentCode(db, phone, code, intent, { client, userAgent })
      return done.completionToken ? { completionToken: done.completionToken, expiresAt: done.expiresAt } : { session: done.session, next: done.next }
    },
  }),

  'auth.completeSignUp': command({
    summary: 'Finish sign-up after the phone code: send the completionToken with your name and a password (at least 8 characters). This creates the account and signs you in; next is setup.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ completionToken: z.string().min(20).max(600), displayName: personName, password: z.string().max(200) }),
    run: async ({ db, ip, client, userAgent }, { completionToken, displayName, password }) => {
      const done = await completeSignUp(db, completionToken, displayName, password, ip, { client, userAgent })
      return { session: done.session, next: done.next }
    },
  }),

  'auth.completeReset': command({
    summary: 'Finish a password reset: send the new password from the reset session. It sets the password, ends the reset session and every other session, and returns a fresh ordinary session and the next step, so you end signed in.',
    access: 'user',
    verifiedPhone: 'exempt',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ password: z.string().max(200) }),
    run: async ({ actor, db, token, client, userAgent }, { password }) => {
      const done = await completeReset(db, actor, token ?? null, password, { client, userAgent })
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
    summary: 'Sign out of this device. Send the refresh token (or the access token) and, to stop push notifications on this device, its APNs token: the session and only that device token of the same account are removed together, and only when this session (or an older build, before sessions were recorded) registered it.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ token: z.string().max(4000).nullish(), deviceToken: z.string().max(256).nullish() }),
    run: async ({ db, token: bearer }, { token, deviceToken }) => {
      await signOutSession(db, token || bearer || null, deviceToken ?? null)
      return { ok: true }
    },
  }),

  'auth.signOutProof': command({
    summary: 'Get a one-purpose sign-out proof for this app session (null for a web session). It can only be sent to auth.signOutWithProof, which signs out exactly this session and unlinks only the registration this same session wrote for deviceToken, if any (a device another session registered is never bound); it is not a login, refresh or bearer credential. The session keeps its latest few proofs; an older one can still sign the session out but can never remove a newer registration.',
    access: 'user',
    verifiedPhone: 'exempt',
    levelGate: 'exempt',
    mutates: true,
    assistant: false,
    input: z.object({ deviceToken: deviceToken.nullish() }),
    run: async ({ actor, db, authKind, authSessionKey }, { deviceToken: token }) => ({
      signOutProof: await mintSignOutProof(db, {
        sessionId: authSessionKey, userId: actor.userId, authKind, registration: token ? await registrationOf(db, actor.userId, token, authSessionKey) : null,
      }),
    }),
  }),

  'auth.signOutWithProof': command({
    summary: 'Finish a sign-out that could not reach the server: send the sign-out proof (no other credential). It signs out the one session it was made for and unlinks only the device registration it was bound to, so a later registration of the same device is never removed. Repeating it is harmless. A proof that is unknown, wrong or expired is refused for good with reason invalid_sign_out_proof.',
    access: 'public',
    mutates: true,
    assistant: false,
    input: z.object({ proof: z.string().max(200) }),
    run: async ({ db }, { proof }) => {
      await redeemSignOutProof(db, proof)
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
    chatBoundary: 'web-session-if-sent',
    input: z.object({ password: z.string().max(200), currentPassword: z.string().max(200).nullish(), chatBoundary: z.unknown().optional() }),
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
