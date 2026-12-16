import { maybeOne, tx, type Db } from '../../db'
import { fail, isUniqueViolation } from '../../errors'
import { newId } from '../../ids'
import { UNSETTLED_NOTE, UNSETTLED_SQL } from '../bookings/status'
import { forgetPlayersInBookings } from './players'
import { CLEAR_CLAIM } from '../payments/direct'
import { formatPhone } from '@/lib/phone'
import { ERROR_REASONS, ME_TABS_COPY } from '@/lib/format'
import { revokeUserSessions } from '../../auth/sessions'
import { acquireStripes, busy, deletionBudgetMs, isRolledBack, lockedAdultGroups, settleDeletedMember } from '../messaging/adult-group-lifecycle'

export interface Identity {
  id: string
  email?: string | null
  phone?: string | null
  name?: string | null
  phoneConfirmed?: boolean
}

export type NextStep = 'setPassword' | 'setup' | 'done'

export interface Actor {
  userId: string
  resettingPassword?: boolean
  hasPassword: boolean
  email: string | null
  phone: string | null
  displayName: string
  username: string
  isAdmin: boolean
  adultConfirmed: boolean
  onboarded: boolean
  playerId: string
  providerId: string | null
  phoneVerified: boolean
  next: NextStep
  needsRatingOrTier: boolean
  canSkipLevel: boolean
}

export function normalizeEmail(email: string | null | undefined): string | null {
  const trimmed = email?.trim().toLowerCase()
  return trimmed ? trimmed : null
}

export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone?.trim()) return null
  const digits = phone.replace(/\D/g, '')
  if (phone.trim().startsWith('+') && digits.length >= 8 && digits.length <= 15) return `+${digits}`
  if (digits.length === 10) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`
  throw fail.badRequest('Enter a valid phone number.', { reason: 'invalid_phone' })
}

const NO_NAME = 'Player'

function fallbackName(identity: Identity): string {
  return identity.name?.trim() || identity.email?.split('@')[0] || NO_NAME
}

const ACTOR_SQL = `
  SELECT u.id AS "userId", u.email, u.phone,
         CASE WHEN u.onboarded_at IS NULL AND u.display_name = '${NO_NAME}' THEN '' ELSE u.display_name END AS "displayName", u.username, u.is_admin AS "isAdmin",
         u.adult_confirmed_at IS NOT NULL AS "adultConfirmed", u.onboarded_at IS NOT NULL AS "onboarded",
         p.id AS "playerId", pr.id AS "providerId",
         (u.phone IS NOT NULL AND u.phone_verified_at IS NOT NULL) AS "phoneVerified",
         CASE WHEN u.password_set_at IS NULL THEN 'setPassword' WHEN u.onboarded_at IS NULL THEN 'setup' ELSE 'done' END AS next,
         u.password_set_at IS NOT NULL AS "hasPassword",
         (u.plays_tennis IS DISTINCT FROM false AND p.utr_singles IS NULL AND p.utr_doubles IS NULL AND p.ntrp IS NULL AND p.wtn IS NULL
           AND p.tier IS NULL) AS "needsRatingOrTier",
         NOT EXISTS (SELECT 1 FROM bookings b WHERE b.player_id = p.id) AS "canSkipLevel"
  FROM users u
  JOIN players p ON p.user_id = u.id
  LEFT JOIN providers pr ON pr.user_id = u.id
  WHERE u.id = $1`

export async function loadActor(db: Db, userId: string): Promise<Actor | null> {
  return maybeOne<Actor>(db, ACTOR_SQL, [userId])
}

async function insertUser(db: Db, identity: Identity): Promise<void> {
  const name = fallbackName(identity).slice(0, 80)
  try {
    await db.query(
      `INSERT INTO users (id, email, phone, display_name) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
      [identity.id, normalizeEmail(identity.email), normalizePhone(identity.phone), name],
    )
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw fail.conflict('This email or phone is already used by another account. Sign in with your mobile number instead.', { reason: 'identity_conflict' })
    }
    throw error
  }
  await db.query(`INSERT INTO players (id, user_id, display_name) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING`, [newId('ply'), identity.id, name])
}

export async function ensureActor(db: Db, identity: Identity): Promise<Actor> {
  const existing = await loadActor(db, identity.id)
  if (existing) {
    if (identity.phoneConfirmed && identity.phone && !existing.phoneVerified && (await stampPhoneSignIn(db, identity.id, identity.phone))) {
      return (await loadActor(db, identity.id))!
    }
    return existing
  }
  await insertUser(db, identity)
  if (identity.phoneConfirmed && identity.phone) await stampPhoneSignIn(db, identity.id, identity.phone)
  if (identity.email) {
    const { attachPendingInvites } = await import('../events/hosts')
    await attachPendingInvites(db, identity.id)
  }
  const created = await loadActor(db, identity.id)
  if (!created) throw new Error('Account creation failed')
  return created
}

async function stampPhoneSignIn(db: Db, userId: string, rawPhone: string): Promise<boolean> {
  const phone = normalizePhone(rawPhone)
  const owner = await maybeOne<{ id: string }>(db, `SELECT id FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL AND id <> $2`, [phone, userId])
  if (owner) return false
  await db.query(
    `UPDATE users SET phone = NULL, email = COALESCE(email, 'released+' || id || '@invalid'), updated_at = now()
     WHERE phone = $1 AND id <> $2 AND phone_verified_at IS NULL`, [phone, userId])
  const rows = await db.query(`UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1 RETURNING id`, [userId, phone])
  if (rows.length) {
    const { attachPendingInvites } = await import('../events/hosts')
    await attachPendingInvites(db, userId)
  }
  return rows.length > 0
}

export async function setEmail(db: Db, userId: string, email: string | null): Promise<void> {
  try {
    await db.query(`UPDATE users SET email = $2, notify_email = CASE WHEN $2::text IS NULL THEN false ELSE notify_email END, updated_at = now() WHERE id = $1`, [userId, normalizeEmail(email)])
  } catch (error) {
    if (isUniqueViolation(error)) throw fail.conflict('Another account already uses that email.', { reason: 'email_taken', field: 'email' })
    throw error
  }
}

export async function setShowNameInNewGroups(db: Db, actor: Actor, show: boolean): Promise<void> {
  const row = await maybeOne<{ adult: boolean }>(db,
    `SELECT (adult_confirmed_at IS NOT NULL AND onboarded_at IS NOT NULL AND deleted_at IS NULL) AS adult FROM users WHERE id = $1 FOR UPDATE`, [actor.userId])
  if (!row) throw fail.notFound('Account')
  if (show && !row.adult) throw fail.forbidden(ERROR_REASONS.setup_required, { reason: 'setup_required' })
  await db.query(`UPDATE users SET show_name_in_new_groups = $2, updated_at = now() WHERE id = $1 AND show_name_in_new_groups IS DISTINCT FROM $2`, [actor.userId, show])
}

type FindVisibility = 'everyone' | 'connections' | 'none'

export interface AccountDetails {
  timezone: string | null
  emailNotifications?: { available: boolean; on: boolean; hint: string | null }
  displayName: string
  email: string | null
  phone: string | null
  phoneText: string | null
  phoneVerified: boolean
  phoneVerifiedAt: Date | null
  notifyEmail: boolean
  notifySms: boolean
  notifyPush: boolean
  username: string
  findVisibility: FindVisibility
  showNameInNewGroups: boolean
  city: string | null
  aboutMe: string | null
  photoUrl: string | null
  playerId: string | null
}

export const ABOUT_ME_MAX = 500

export function normalizeAboutMe(raw: string | null): string | null {
  if (raw === null) return null
  const text = raw.replace(/\r\n?/g, '\n').trim()
  if (!text) return null
  if (!text.isWellFormed() || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) throw fail.badRequest(ERROR_REASONS.about_me_invalid, { reason: 'about_me_invalid', field: 'aboutMe' })
  if ([...text].length > ABOUT_ME_MAX) throw fail.badRequest(ERROR_REASONS.about_me_too_long, { reason: 'about_me_too_long', field: 'aboutMe', max: ABOUT_ME_MAX })
  return text
}

export async function getAccount(db: Db, userId: string): Promise<AccountDetails> {
  const row = await maybeOne<AccountDetails>(db,
    `SELECT CASE WHEN onboarded_at IS NULL AND display_name = '${NO_NAME}' THEN '' ELSE display_name END AS "displayName", email, phone, (phone IS NOT NULL AND phone_verified_at IS NOT NULL) AS "phoneVerified",
       phone_verified_at AS "phoneVerifiedAt", notify_email AS "notifyEmail", notify_sms AS "notifySms",
       notify_push AS "notifyPush", timezone, username, find_visibility AS "findVisibility", show_name_in_new_groups AS "showNameInNewGroups", city, about_me AS "aboutMe", avatar_url AS "photoUrl",
       (SELECT p.id FROM players p WHERE p.user_id = users.id AND p.removed_at IS NULL) AS "playerId"
     FROM users WHERE id = $1`, [userId])
  if (!row) throw fail.notFound('Account')
  const hasEmail = Boolean(row.email)
  return { ...row, phoneText: formatPhone(row.phone), emailNotifications: { available: hasEmail, on: hasEmail && row.notifyEmail, hint: hasEmail ? null : ME_TABS_COPY.emailHint } }
}

const DELETION_BLOCKERS = {
  booking: `Cancel your upcoming bookings first. ${UNSETTLED_NOTE}`,
  teaching: `Cancel your upcoming booked lessons first so your players are told and refunded. ${UNSETTLED_NOTE}`,
  charging: 'A card payment is going through. Try again in a few minutes.',
  owing: 'Pay what’s left first: pay from the booking, or ask your coach to mark it paid or drop the charge.',
  hosting: 'Cancel the camps and tournaments you organize first, so everyone signed up is told and refunded.',
}

async function deletionBlocker(t: Db, userId: string): Promise<string | null> {
  const row = await maybeOne<{ reason: keyof typeof DELETION_BLOCKERS }>(t,
    `SELECT 'booking' AS reason FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id
       WHERE (p.user_id = $1 OR p.guardian_user_id = $1 OR b.booked_by_user_id = $1) AND ${UNSETTLED_SQL}
     UNION ALL
     SELECT 'teaching' FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id
       WHERE pr.user_id = $1 AND ${UNSETTLED_SQL}
     UNION ALL
     SELECT 'charging' FROM bookings b JOIN providers pr ON pr.id = b.provider_id
       WHERE b.payment_status = 'charging' AND (b.booked_by_user_id = $1 OR pr.user_id = $1)
     UNION ALL
     SELECT 'owing' FROM bookings b WHERE b.booked_by_user_id = $1 AND b.payment_status IN ('due','failed')
     UNION ALL
     SELECT 'hosting' FROM events e JOIN providers pr ON pr.id = e.creator_provider_id
       WHERE pr.user_id = $1 AND e.status IN ('draft','published')
         AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = e.id AND r.status IN ('held','confirmed','waitlisted','offered'))
     LIMIT 1`, [userId])
  return row ? DELETION_BLOCKERS[row.reason] : null
}

export async function deleteAccount(db: Db, actor: Actor): Promise<void> {
  try {
    await deleteAccountTx(actor)
  } catch (error) {
    if (isRolledBack(error)) throw busy('deletion_busy')
    throw error
  }
}

async function deleteAccountTx(actor: Actor): Promise<void> {
  await tx(async (t) => {
    await acquireStripes(t, [actor.userId], 'exclusive', { budgetMs: deletionBudgetMs(), reason: 'deletion_busy' })
    await t.query(`SELECT 1 FROM sessions s JOIN providers pr ON pr.id = s.provider_id WHERE pr.user_id = $1 AND s.status = 'scheduled' FOR UPDATE OF s`, [actor.userId])
    const blocker = await deletionBlocker(t, actor.userId)
    if (blocker) throw fail.conflict(blocker)
    const players = await t.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1 OR user_id = $1`, [actor.userId])
    await forgetPlayersInBookings(t, players.map((p) => p.id))
    await t.query(`DELETE FROM players WHERE guardian_user_id = $1`, [actor.userId])
    await t.query(`DELETE FROM photos WHERE user_id = $1`, [actor.userId])
    await t.query(`UPDATE players SET avatar_url = NULL WHERE user_id = $1`, [actor.userId])
    await settleDeletedMember(t, actor.userId, await lockedAdultGroups(t, actor.userId))
    await t.query(`DELETE FROM conversation_members WHERE user_id = $1`, [actor.userId])
    await t.query(`UPDATE event_hosts SET status = 'removed' WHERE user_id = $1 AND role = 'cohost' AND status IN ('invited','accepted','pending_host_approval')`, [actor.userId])
    await t.query(`DELETE FROM event_hosts h USING users u WHERE u.id = $1 AND h.user_id IS NULL AND h.status = 'invited'
                   AND (lower(h.invite_email) = lower(u.email) OR h.invite_phone = u.phone)`, [actor.userId])
    for (const table of ['assistant_messages', 'assistant_pending_actions', 'notifications', 'payment_methods', 'devices', 'calendar_feeds', 'todo_done', 'support_messages']) {
      await t.query(`DELETE FROM ${table} WHERE user_id = $1`, [actor.userId])
    }
    await t.query(`DELETE FROM lesson_notes WHERE provider_id IN (SELECT id FROM providers WHERE user_id = $1)`, [actor.userId])
    await t.query(`DELETE FROM phone_change_challenges WHERE user_id = $1`, [actor.userId])
    await t.query(`DELETE FROM password_change_proofs WHERE user_id = $1`, [actor.userId])
    await t.query(`DELETE FROM phone_change_notices WHERE user_id = $1`, [actor.userId])
    await t.query(`UPDATE offerings o SET status = 'archived' FROM providers pr WHERE pr.user_id = $1 AND o.provider_id = pr.id`, [actor.userId])
    await t.query(`UPDATE sessions s SET status = 'cancelled', cancel_reason = 'No longer offered' FROM providers pr
                   WHERE pr.user_id = $1 AND s.provider_id = pr.id AND s.status = 'scheduled' AND s.starts_at > now()`, [actor.userId])
    await t.query(`UPDATE payments p SET status = 'canceled', updated_at = now() FROM providers pr
                   WHERE pr.user_id = $1 AND p.provider_id = pr.id AND p.status IN ('pending','failed')`, [actor.userId])
    await t.query(`UPDATE bookings b SET payment_status = 'waived', ${CLEAR_CLAIM}, updated_at = now() FROM providers pr
                   WHERE pr.user_id = $1 AND b.provider_id = pr.id AND b.payment_status IN ('due','failed')`, [actor.userId])
    await t.query(`DELETE FROM provider_certifications c USING providers pr WHERE pr.user_id = $1 AND c.provider_id = pr.id`, [actor.userId])
    await t.query(`UPDATE providers SET listed = false, charges_enabled = false, payouts_enabled = false, bio = NULL, headline = NULL,
                     slug = 'deleted-' || substr(md5(id), 1, 12) WHERE user_id = $1`, [actor.userId])
    await t.query(`UPDATE players SET display_name = 'Deleted player', birth_date = NULL, gender = NULL, utr_singles = NULL, utr_doubles = NULL,
                     ntrp = NULL, wtn = NULL, utr_profile_id = NULL WHERE user_id = $1`, [actor.userId])
    await t.query(`UPDATE users SET display_name = 'Deleted user', about_me = NULL, username = 'deleted_' || substr(md5(id), 1, 12), email = 'deleted+' || id || '@invalid', phone = NULL, phone_verified_at = NULL, avatar_url = NULL, password_hash = NULL,
                     notify_email = false, notify_sms = false, notify_push = false, stripe_customer_id = NULL, deleted_at = COALESCE(deleted_at, now()) WHERE id = $1`, [actor.userId])
    await t.query(`DELETE FROM calendar_provider_feeds WHERE user_id = $1`, [actor.userId])
    const { deleteOAuthAccountData } = await import('../../mcp/oauth/users')
    await deleteOAuthAccountData(t, actor.userId)
    await revokeUserSessions(t, actor.userId)
  })
}

export async function findUserIdByContact(db: Db, contact: { email?: string | null; phone?: string | null }): Promise<string | null> {
  const email = normalizeEmail(contact.email)
  const phone = normalizePhone(contact.phone)
  if (!email && !phone) return null
  const row = await maybeOne<{ id: string }>(db,
    `SELECT id FROM users WHERE ($1::text IS NOT NULL AND lower(email) = $1) OR ($2::text IS NOT NULL AND phone = $2) LIMIT 1`,
    [email, phone])
  return row?.id ?? null
}
