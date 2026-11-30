import { createHmac, randomInt, timingSafeEqual } from 'crypto'
import { logger } from '@/lib/logger'
import { authMode, secret, smsMode } from '../../config'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { consume } from '../../ratelimit'
import { sendSms } from '../notifications/channels'
import { normalizePhone, type Actor } from './accounts'
import { attachPendingInvites } from '../events/hosts'
import { PHONE_NOT_SUPPORTED, formatPhone, toNorthAmericanPhone } from '@/lib/phone'

const CODE_TTL_MS = 10 * 60_000
const RESEND_MS = 30_000
const MAX_ATTEMPTS = 5
export const DEV_PHONE_CODE = '000000'

const hash = (userId: string, phone: string, code: string) =>
  createHmac('sha256', secret('LINK_SECRET')).update(`phone:${userId}:${phone}:${code}`).digest('hex')

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function requirePhone(raw: string): string {
  const phone = normalizePhone(raw)
  if (!phone) throw fail.badRequest('Enter your mobile number.', { reason: 'invalid_phone' })
  if (!toNorthAmericanPhone(phone)) throw fail.badRequest(PHONE_NOT_SUPPORTED, { reason: 'phone_not_supported' })
  return phone
}

const IP_CODES_PER_HOUR = 10
const ALL_CODES_PER_HOUR = 300

async function assertNotTaken(db: Db, userId: string, phone: string): Promise<void> {
  const owner = await maybeOne(db, `SELECT 1 FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL AND id <> $2`, [phone, userId])
  if (owner) throw fail.conflict('That number is already verified on another account. Sign in with it instead.', { reason: 'phone_taken' })
}

export interface CodeSent { phone: string; phoneText: string; expiresAt: Date; resendAt: Date; attemptsLeft: number }

export async function sendPhoneCode(db: Db, actor: Actor, rawPhone: string, ip: string | null = null): Promise<CodeSent> {
  const phone = requirePhone(rawPhone)
  await assertNotTaken(db, actor.userId, phone)
  const live = await maybeOne<{ resendAt: Date }>(db, `SELECT resend_at AS "resendAt" FROM phone_verifications WHERE user_id = $1`, [actor.userId])
  if (live && new Date(live.resendAt).getTime() > Date.now()) {
    throw fail.rateLimited({ reason: 'resend_too_soon', resendAt: live.resendAt })
  }
  const dev = authMode() === 'dev'
  if (!dev && smsMode() === 'off') {
    logger.error('auth.phone_code_sms_unavailable', {})
    throw fail.unavailable('We can’t send text messages right now. Please try again later.', { reason: 'sms_unavailable' })
  }
  if (!(await consume(db, 'phone-code:all', ALL_CODES_PER_HOUR, 3600)) || (ip && !(await consume(db, `phone-code:ip:${ip}`, IP_CODES_PER_HOUR, 3600)))
    || !(await consume(db, `phone-code:user:${actor.userId}`, 5, 3600)) || !(await consume(db, `phone-code:number:${phone}`, 5, 3600))) {
    throw fail.rateLimited({ reason: 'rate_limited' })
  }
  const code = dev ? DEV_PHONE_CODE : String(randomInt(0, 1_000_000)).padStart(6, '0')
  const now = Date.now()
  const expiresAt = new Date(now + CODE_TTL_MS)
  const resendAt = new Date(now + RESEND_MS)
  await db.query(
    `INSERT INTO phone_verifications (user_id, phone, code_hash, expires_at, resend_at, attempts, created_at) VALUES ($1, $2, $3, $4, $5, 0, now())
     ON CONFLICT (user_id) DO UPDATE SET phone = $2, code_hash = $3, expires_at = $4, resend_at = $5, attempts = 0, created_at = now()`,
    [actor.userId, phone, hash(actor.userId, phone, code), expiresAt, resendAt])
  if (dev) logger.info('auth.phone_code_dev', { code })
  await sendSms(phone, `Your Vamoverse code is ${code}. It expires in 10 minutes.`)
  return { phone, phoneText: formatPhone(phone)!, expiresAt, resendAt, attemptsLeft: MAX_ATTEMPTS }
}

export async function claimUnverifiedPhone(db: Db, userId: string, phone: string): Promise<void> {
  await db.query(
    `UPDATE users SET phone = NULL, email = COALESCE(email, 'released+' || id || '@invalid'), updated_at = now()
     WHERE phone = $1 AND id <> $2 AND phone_verified_at IS NULL`, [phone, userId])
}

export async function verifyPhone(db: Db, actor: Actor, rawPhone: string, code: string): Promise<{ phone: string; phoneText: string; phoneVerified: true; phoneVerifiedAt: Date }> {
  const phone = requirePhone(rawPhone)
  const [claimed] = await db.query<{ codeHash: string; attempts: number }>(
    `UPDATE phone_verifications SET attempts = attempts + 1
     WHERE user_id = $1 AND phone = $2 AND attempts < $3 AND expires_at > now() RETURNING code_hash AS "codeHash", attempts`,
    [actor.userId, phone, MAX_ATTEMPTS])
  if (!claimed) {
    const row = await maybeOne<{ phone: string; expiresAt: Date; attempts: number }>(db,
      `SELECT phone, expires_at AS "expiresAt", attempts FROM phone_verifications WHERE user_id = $1`, [actor.userId])
    if (!row || row.phone !== phone) throw fail.badRequest('Send a code to this number first.', { reason: 'no_code' })
    if (row.attempts >= MAX_ATTEMPTS) throw fail.badRequest('Too many wrong codes. Send a new one.', { reason: 'too_many_attempts' })
    throw fail.badRequest('That code has expired. Send a new one.', { reason: 'code_expired' })
  }
  if (!sameHash(claimed.codeHash, hash(actor.userId, phone, code.trim()))) {
    const attemptsLeft = Math.max(0, MAX_ATTEMPTS - claimed.attempts)
    throw fail.badRequest('That code isn’t right.', { reason: attemptsLeft ? 'code_wrong' : 'too_many_attempts', attemptsLeft })
  }
  const row = { codeHash: claimed.codeHash }
  return tx(async (t) => {
    const consumed = await t.query(`DELETE FROM phone_verifications WHERE user_id = $1 AND code_hash = $2 RETURNING user_id`, [actor.userId, row.codeHash])
    if (!consumed.length) throw fail.badRequest('Send a code to this number first.', { reason: 'no_code' })
    await assertNotTaken(t, actor.userId, phone)
    await claimUnverifiedPhone(t, actor.userId, phone)
    const [done] = await t.query<{ at: Date }>(
      `UPDATE users SET phone = $2, phone_verified_at = now(), updated_at = now() WHERE id = $1 RETURNING phone_verified_at AS at`, [actor.userId, phone])
    await attachPendingInvites(t, actor.userId)
    return { phone, phoneText: formatPhone(phone)!, phoneVerified: true as const, phoneVerifiedAt: done.at }
  })
}

export async function setTexts(db: Db, userId: string, notifySms: boolean): Promise<void> {
  await db.query(`UPDATE users SET notify_sms = $2, sms_asked_at = now(), updated_at = now() WHERE id = $1`, [userId, notifySms])
}

export async function devAutoVerify(db: Db, userId: string): Promise<void> {
  if (authMode() !== 'dev') throw new Error('devAutoVerify is for development only')
  const user = await maybeOne<{ phone: string | null; verified: boolean }>(db,
    `SELECT phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1`, [userId])
  if (!user) return
  const free = async (phone: string) => !(await maybeOne(db, `SELECT 1 FROM users WHERE phone = $1 AND id <> $2`, [phone, userId]))
  let phone = user.verified ? null : user.phone && (await free(user.phone)) ? user.phone : null
  if (!user.verified && !phone) {
    const seed = parseInt(createHmac('sha256', 'dev-phone').update(userId).digest('hex').slice(0, 8), 16)
    for (let i = 0; i < 80_000 && !phone; i++) {
      const n = (seed + i) % 80_000
      const candidate = `+1${200 + Math.floor(n / 100)}55501${String(n % 100).padStart(2, '0')}`
      if (await free(candidate)) phone = candidate
    }
  }
  await db.query(
    `UPDATE users SET phone = COALESCE($2, phone), phone_verified_at = COALESCE(phone_verified_at, now()),
       sms_asked_at = COALESCE(sms_asked_at, now()), updated_at = now() WHERE id = $1`, [userId, phone])
  await db.query(
    `UPDATE players p SET tier = 'intermediate', updated_at = now() FROM users u
     WHERE p.user_id = u.id AND u.id = $1 AND u.onboarded_at IS NOT NULL AND u.plays_tennis IS DISTINCT FROM false
       AND p.utr_singles IS NULL AND p.utr_doubles IS NULL AND p.ntrp IS NULL AND p.wtn IS NULL AND p.tier IS NULL`, [userId])
}
