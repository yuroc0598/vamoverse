import { createHmac, randomBytes, randomInt } from 'crypto'
import { after } from 'next/server'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { formatPhone } from '@/lib/phone'
import { AUTH_COPY, ERROR_REASONS } from '@/lib/format'
import { command } from '../../commands/define'
import { devCodes, secret, smsDailyBudget } from '../../config'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { bump, clearLimit, consume, isLimited, tryConsume } from '../../ratelimit'
import { sendSms } from '../notifications/channels'
import { safeProviderError } from '../notifications/phone-change-notices'
import { CODE_TTL_MS, DAY, DEV_PHONE_CODE, HOUR, MAX_ATTEMPTS, RESEND_MS, checkPassword, countsIp, hashPassword, limit, passwordMatches, retryAt, same, tooMany, tryPassword, wrongPassword } from './auth'
import { revokeAssistantAccess } from '../../auth/sessions'

const PROOF_MS = 10 * 60_000
const REPLAY_MS = 2 * 60_000
const WRONG_PER_DAY = 10
const WEAK_CAP = 10
const PROOF_SHAPE = /^pwp_[A-Za-z0-9_-]{43}$/

interface UserRow { hash: string | null; phone: string | null; verified: boolean }
interface Ctx { actor: { userId: string }; db: Db; ip: string | null; authSessionKey?: string | null }
type Failure = { error: Error }

const key = () => createHmac('sha256', secret('AUTH_SECRET')).update('vamo:password-step-up:v1').digest()
const keyed = (label: string, ...parts: string[]) => createHmac('sha256', key()).update([label, ...parts].join('\u0000')).digest('hex')
const stampOf = (hash: string | null) => (hash ? keyed('credential', hash) : 'none')
const proofHashOf = (userId: string, proof: string) => keyed('proof', userId, proof)
const codeHashOf = (userId: string, phone: string, code: string) => keyed('code', userId, phone, code)
const mintProof = () => `pwp_${randomBytes(32).toString('base64url')}`

const proofInvalid = () => fail.forbidden(ERROR_REASONS.proof_invalid, { reason: 'proof_invalid' })
const proofExpired = () => fail.forbidden(ERROR_REASONS.proof_expired, { reason: 'proof_expired' })
const unavailable = (retryAtDate: Date) => fail.unavailable(ERROR_REASONS.auth_unavailable, { reason: 'auth_unavailable', retryAt: retryAtDate })
const wrongKey = (userId: string) => `password-step-up-wrong:${userId}`

const sessionOf = (ctx: Ctx): string => {
  if (!ctx.authSessionKey) throw proofInvalid()
  return ctx.authSessionKey
}

async function loadUser(db: Db, userId: string, lock: 'SHARE' | 'UPDATE'): Promise<UserRow> {
  const row = await maybeOne<UserRow>(db,
    `SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1 FOR ${lock}`, [userId])
  if (!row) throw proofInvalid()
  return row
}

async function liveSession(db: Db, sessionId: string): Promise<boolean> {
  return Boolean(await maybeOne(db,
    `SELECT 1 FROM auth_sessions WHERE id = $1 AND revoked_at IS NULL AND (password_reset_until IS NULL OR password_reset_until <= now())`, [sessionId]))
}

async function chargeThrottles(db: Db, userId: string, sessionId: string, ip: string | null): Promise<void> {
  await limit(db, [
    ...(countsIp(ip) ? [[`password-step-up:ip:${ip}`, 60] as [string, number]] : []),
    [`password-step-up:user:${userId}`, 8],
    [`password-step-up:user-day:${userId}`, 20, DAY],
    [`password-step-up:session:${sessionId}`, 8],
  ])
}

async function writeProven(db: Db, userId: string, sessionId: string, method: 'password' | 'sms', stamp: string, phone: string | null): Promise<{ proof: string; expiresAt: Date }> {
  const proof = mintProof()
  const expiresAt = new Date(Date.now() + PROOF_MS)
  await db.query(
    `INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, code_hash, proof_hash, attempts, weak_attempts, expires_at, resend_at, used_at, result_stamp, signed_out)
     VALUES ($1, $2, $3, 'proven', $4, $5, NULL, $6, 0, 0, $7, NULL, NULL, NULL, NULL)
     ON CONFLICT (user_id) DO UPDATE SET session_id = $2, method = $3, state = 'proven', credential_stamp = $4, phone = $5, code_hash = NULL, proof_hash = $6, attempts = 0, weak_attempts = 0,
       expires_at = $7, resend_at = NULL, used_at = NULL, result_stamp = NULL, signed_out = NULL, created_at = now()`,
    [userId, sessionId, method, stamp, phone, proofHashOf(userId, proof), expiresAt])
  return { proof, expiresAt }
}

export async function passwordProof(ctx: Ctx, input: { currentPassword: string }): Promise<{ proof: string; expiresAt: Date }> {
  const { db, actor } = ctx
  const sessionId = sessionOf(ctx)
  await chargeThrottles(db, actor.userId, sessionId, ctx.ip)
  const pre = await maybeOne<UserRow>(db, `SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1`, [actor.userId])
  if (!pre) throw proofInvalid()
  if (!pre.hash) throw fail.badRequest(ERROR_REASONS.no_password, { reason: 'no_password', field: 'currentPassword' })
  if (!input.currentPassword) throw fail.badRequest(AUTH_COPY.currentPasswordNeeded, { reason: 'current_password_required', field: 'currentPassword' })
  const [hour, day] = [await bump(db, `password-step-up:pw:${actor.userId}`, HOUR), await bump(db, `password-step-up:pw-day:${actor.userId}`, DAY)]
  if (hour > 10) await tooMany(db, `password-step-up:pw:${actor.userId}`, HOUR)
  if (day > 30) await tooMany(db, `password-step-up:pw-day:${actor.userId}`, DAY)
  const tried = await tryPassword(db, pre.phone ?? actor.userId, input.currentPassword, pre.hash)
  if (!tried.ok) throw wrongPassword(tried.left, 'currentPassword')
  return tx(async (t) => {
    const user = await loadUser(t, actor.userId, 'SHARE')
    if (stampOf(user.hash) !== stampOf(pre.hash) || !(await liveSession(t, sessionId))) throw proofInvalid()
    return writeProven(t, actor.userId, sessionId, 'password', stampOf(user.hash), null)
  })
}

const SMS_TEXT = (code: string) => `Vamoverse code to change your password: ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this text.`

async function gateCapacity(db: Db): Promise<void> {
  if (devCodes()) return
  const budget = smsDailyBudget()
  const shared = await isLimited(db, 'sms-budget:day', budget, DAY)
  const allocation = await isLimited(db, 'sms-budget:password-change:day', Math.max(1, Math.floor(budget / 10)), DAY)
  if (!shared && !allocation) return
  const times = [...(shared ? [await retryAt(db, 'sms-budget:day', DAY)] : []), ...(allocation ? [await retryAt(db, 'sms-budget:password-change:day', DAY)] : [])]
  throw unavailable(new Date(Math.max(...times.map((d) => d.getTime()))))
}

async function dispatch(db: Db, userId: string, phone: string, code: string | null): Promise<void> {
  if (!code) return
  const deliver = async () => {
    try {
      if (!(await sendSms(phone, SMS_TEXT(code)))) logger.error('password_step_up.sms_not_sent', { userId })
    } catch (error) {
      logger.error('password_step_up.sms_failed', { userId, reason: safeProviderError(error) })
    }
  }
  try {
    after(deliver)
  } catch (error) {
    logger.error('password_step_up.after_unavailable', { userId, reason: safeProviderError(error) })
    await db.query(`DELETE FROM password_change_proofs WHERE user_id = $1 AND state = 'pending'`, [userId])
    throw unavailable(await retryAt(db, `password-step-up:resend:${userId}`, RESEND_MS / 1000))
  }
}

export async function passwordCodeSend(ctx: Ctx): Promise<{ phoneText: string; expiresAt: Date; resendAt: Date; attemptsLeft: number }> {
  const { db, actor } = ctx
  const sessionId = sessionOf(ctx)
  if (await isLimited(db, wrongKey(actor.userId), WRONG_PER_DAY, DAY)) throw fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(db, wrongKey(actor.userId), DAY) })
  await gateCapacity(db)
  await chargeThrottles(db, actor.userId, sessionId, ctx.ip)
  const pre = await maybeOne<UserRow>(db, `SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1`, [actor.userId])
  if (!pre || !pre.phone || !pre.verified) throw proofInvalid()
  const resendKey = `password-step-up:resend:${actor.userId}`
  if (!(await consume(db, resendKey, 1, RESEND_MS / 1000))) throw fail.rateLimited({ reason: 'resend_too_soon', resendAt: await retryAt(db, resendKey, RESEND_MS / 1000) })
  const phone = pre.phone
  const out = await tx(async (t) => {
    const user = await loadUser(t, actor.userId, 'SHARE')
    if (user.phone !== phone || !user.verified || stampOf(user.hash) !== stampOf(pre.hash) || !(await liveSession(t, sessionId))) throw proofInvalid()
    const realSend = !devCodes()
    const budget = smsDailyBudget()
    await t.query('SAVEPOINT password_admission')
    const allocation = await tryConsume(t, realSend ? 'sms-budget:password-change:day' : `password-step-up:scratch:${actor.userId}`, realSend ? Math.max(1, Math.floor(budget / 10)) : 2_000_000_000, DAY)
    const shared = allocation && (await tryConsume(t, realSend ? 'sms-budget:day' : `password-step-up:scratch-b:${actor.userId}`, realSend ? budget : 2_000_000_000, DAY))
    if (!(allocation && shared)) {
      await t.query('ROLLBACK TO SAVEPOINT password_admission')
      throw unavailable(await retryAt(t, 'sms-budget:day', DAY))
    }
    await t.query('RELEASE SAVEPOINT password_admission')
    const code = devCodes() ? DEV_PHONE_CODE : String(randomInt(1_000_000)).padStart(6, '0')
    const now = Date.now()
    const expiresAt = new Date(now + CODE_TTL_MS)
    const resendAt = new Date(now + RESEND_MS)
    await t.query(
      `INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, code_hash, proof_hash, attempts, weak_attempts, expires_at, resend_at)
       VALUES ($1, $2, 'sms', 'pending', $3, $4, $5, NULL, 0, 0, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET session_id = $2, method = 'sms', state = 'pending', credential_stamp = $3, phone = $4, code_hash = $5, proof_hash = NULL, attempts = 0, weak_attempts = 0,
         expires_at = $6, resend_at = $7, used_at = NULL, result_stamp = NULL, signed_out = NULL, created_at = now()`,
      [actor.userId, sessionId, stampOf(user.hash), phone, codeHashOf(actor.userId, phone, code), expiresAt, resendAt])
    return { expiresAt, resendAt, sendCode: realSend ? code : null }
  })
  await dispatch(db, actor.userId, phone, out.sendCode)
  return { phoneText: formatPhone(phone)!, expiresAt: out.expiresAt, resendAt: out.resendAt, attemptsLeft: MAX_ATTEMPTS }
}

interface ProofRow {
  state: 'pending' | 'proven' | 'used'
  method: 'password' | 'sms'
  sessionId: string
  phone: string | null
  stamp: string
  codeHash: string | null
  proofHash: string | null
  attempts: number
  expiresAt: Date
  usedAt: Date | null
  resultStamp: string | null
  signedOut: number | null
}

const loadProof = (t: Db, userId: string) => maybeOne<ProofRow>(t,
  `SELECT state, method, session_id AS "sessionId", phone, credential_stamp AS stamp, code_hash AS "codeHash", proof_hash AS "proofHash", attempts, expires_at AS "expiresAt",
     used_at AS "usedAt", result_stamp AS "resultStamp", signed_out AS "signedOut"
   FROM password_change_proofs WHERE user_id = $1 FOR UPDATE`, [userId])

export async function passwordCodeVerify(ctx: Ctx, input: { code: string }): Promise<{ proof: string; expiresAt: Date }> {
  const { db, actor } = ctx
  const sessionId = sessionOf(ctx)
  if (await isLimited(db, wrongKey(actor.userId), WRONG_PER_DAY, DAY)) throw fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(db, wrongKey(actor.userId), DAY) })
  const outcome = await tx<Failure | { proof: string; expiresAt: Date }>(async (t) => {
    const user = await loadUser(t, actor.userId, 'SHARE')
    const row = await loadProof(t, actor.userId)
    const drop = () => t.query(`DELETE FROM password_change_proofs WHERE user_id = $1`, [actor.userId])
    if (!row || row.method !== 'sms' || row.state !== 'pending') return { error: fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' }) }
    if (new Date(row.expiresAt).getTime() <= Date.now()) return { error: fail.badRequest(ERROR_REASONS.code_expired, { reason: 'code_expired' }) }
    if (row.attempts >= MAX_ATTEMPTS) return { error: fail.badRequest(ERROR_REASONS.too_many_attempts, { reason: 'too_many_attempts' }) }
    if (row.sessionId !== sessionId || !(await liveSession(t, sessionId))) { await drop(); return { error: proofInvalid() } }
    if (stampOf(user.hash) !== row.stamp || (user.phone ?? null) !== row.phone || !user.verified) { await drop(); return { error: proofInvalid() } }
    const attempts = row.attempts + 1
    await t.query(`UPDATE password_change_proofs SET attempts = $2 WHERE user_id = $1`, [actor.userId, attempts])
    if (!row.codeHash || !same(codeHashOf(actor.userId, row.phone!, input.code.trim()), row.codeHash)) {
      const tries = await bump(t, wrongKey(actor.userId), DAY)
      if (tries >= WRONG_PER_DAY) {
        await drop()
        return { error: fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(t, wrongKey(actor.userId), DAY) }) }
      }
      const attemptsLeft = Math.max(0, MAX_ATTEMPTS - attempts)
      return { error: fail.badRequest(attemptsLeft ? ERROR_REASONS.code_wrong : ERROR_REASONS.too_many_attempts, { reason: attemptsLeft ? 'code_wrong' : 'too_many_attempts', attemptsLeft, field: 'code' }) }
    }
    await clearLimit(t, wrongKey(actor.userId))
    return writeProven(t, actor.userId, sessionId, 'sms', row.stamp, row.phone)
  })
  if ('error' in outcome) throw outcome.error
  return outcome
}

export async function changePassword(ctx: Ctx, input: { proof: string; password: string }): Promise<{ changed: true; signedOutOtherDevices: number }> {
  const { db, actor } = ctx
  const sessionId = sessionOf(ctx)
  if (!PROOF_SHAPE.test(input.proof)) throw proofInvalid()
  const given = proofHashOf(actor.userId, input.proof)
  const pre = await maybeOne<{ proofHash: string | null; sessionId: string; state: string; usedAt: Date | null; resultStamp: string | null; hash: string | null }>(db,
    `SELECT p.proof_hash AS "proofHash", p.session_id AS "sessionId", p.state, p.used_at AS "usedAt", p.result_stamp AS "resultStamp", u.password_hash AS hash
     FROM password_change_proofs p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1`, [actor.userId])
  if (!pre || !pre.proofHash || !same(pre.proofHash, given) || pre.sessionId !== sessionId) throw proofInvalid()
  let hashed: string | null = null
  let replayMatches: boolean | null = null
  if (pre.state === 'used') {
    const eligible = pre.usedAt !== null && Date.now() - new Date(pre.usedAt).getTime() <= REPLAY_MS && pre.resultStamp === stampOf(pre.hash)
    replayMatches = eligible && pre.hash !== null ? await passwordMatches(input.password, pre.hash) : false
  }
  if (pre.state === 'proven') {
    try {
      checkPassword(input.password)
    } catch (error) {
      const left = await maybeOne<{ weak: number }>(db,
        `UPDATE password_change_proofs SET weak_attempts = weak_attempts + 1 WHERE user_id = $1 AND proof_hash = $2 AND state = 'proven' RETURNING weak_attempts AS weak`, [actor.userId, given])
      if (left && left.weak >= WEAK_CAP) await db.query(`DELETE FROM password_change_proofs WHERE user_id = $1 AND proof_hash = $2`, [actor.userId, given])
      throw error
    }
    hashed = await hashPassword(input.password)
  }
  const outcome = await tx<Failure | { changed: true; signedOutOtherDevices: number }>(async (t) => {
    const user = await loadUser(t, actor.userId, 'UPDATE')
    const row = await loadProof(t, actor.userId)
    if (!row || !row.proofHash || !same(row.proofHash, given) || row.sessionId !== sessionId || !(await liveSession(t, sessionId))) return { error: proofInvalid() }
    if (row.state === 'used') {
      const fresh = row.usedAt !== null && Date.now() - new Date(row.usedAt).getTime() <= REPLAY_MS
      if (!fresh || row.resultStamp !== stampOf(user.hash) || !user.hash) return { error: proofInvalid() }
      const samePassword = replayMatches !== null && stampOf(pre.hash) === stampOf(user.hash) ? replayMatches : await passwordMatches(input.password, user.hash)
      return samePassword ? { changed: true, signedOutOtherDevices: row.signedOut ?? 0 } : { error: proofInvalid() }
    }
    if (row.state !== 'proven' || hashed === null) return { error: proofInvalid() }
    if (new Date(row.expiresAt).getTime() <= Date.now()) return { error: proofExpired() }
    if (stampOf(user.hash) !== row.stamp || (row.method === 'sms' && ((user.phone ?? null) !== row.phone || !user.verified))) {
      await t.query(`DELETE FROM password_change_proofs WHERE user_id = $1`, [actor.userId])
      return { error: proofInvalid() }
    }
    await t.query(`UPDATE users SET password_hash = $2, password_set_at = now(), updated_at = now() WHERE id = $1`, [actor.userId, hashed])
    const revoked = await t.query(`UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2 RETURNING id`, [actor.userId, sessionId])
    await t.query(`DELETE FROM devices WHERE user_id = $1 AND registration_session IS DISTINCT FROM $2`, [actor.userId, sessionId])
    if (user.phone) await t.query(`DELETE FROM auth_codes WHERE phone = $1 AND purpose = 'resetPassword'`, [user.phone])
    await t.query(
      `UPDATE password_change_proofs SET state = 'used', used_at = now(), result_stamp = $2, signed_out = $3, code_hash = NULL WHERE user_id = $1`,
      [actor.userId, stampOf(hashed), revoked.length])
    return { changed: true, signedOutOtherDevices: revoked.length }
  })
  if ('error' in outcome) throw outcome.error
  // Signed-in password change pivots the credential: assistants disconnect
  // even though this session stays live (never on plain sign-out).
  await revokeAssistantAccess(db, actor.userId)
  logger.info('account.password_changed', { userId: actor.userId, sessionId })
  return outcome
}

export const passwordStepUpCommands = {
  'account.passwordProof': command({
    summary: 'Step 1 of changing your password: prove it is you with your current password. Returns a proof (a secret that lasts 10 minutes, works once, and only on this device) to send with account.changePassword. If you have no password, or forgot it, use account.passwordCodeSend instead.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: z.object({ currentPassword: z.string().max(200) }),
    run: (ctx, input) => passwordProof(ctx, input),
  }),
  'account.passwordCodeSend': command({
    summary: 'Text a 6-digit code to your current verified mobile number, to prove it is you before changing your password. Works for accounts with or without a password. The answer says when you can ask again (resendAt, 30 seconds).',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: z.object({}),
    run: (ctx) => passwordCodeSend(ctx),
  }),
  'account.passwordCodeVerify': command({
    summary: 'Enter the 6-digit code from account.passwordCodeSend. Returns a proof (a secret that lasts 10 minutes, works once, and only on this device) to send with account.changePassword.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') }),
    run: (ctx, input) => passwordCodeVerify(ctx, input),
  }),
  'account.changePassword': command({
    summary: 'Set a new password (at least 8 characters) with a proof from account.passwordProof or account.passwordCodeVerify. No current password is sent. This device stays signed in; every other device is signed out. Returns how many other devices were signed out.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: z.object({ proof: z.string().max(100), password: z.string().max(200) }),
    run: (ctx, input) => changePassword(ctx, input),
  }),
}
