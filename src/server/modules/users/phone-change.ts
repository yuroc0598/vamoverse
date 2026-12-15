import { createHmac, randomBytes, randomInt } from 'crypto'
import { after } from 'next/server'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { formatPhone } from '@/lib/phone'
import { AUTH_COPY, ERROR_REASONS } from '@/lib/format'
import { command } from '../../commands/define'
import { devCodes, secret, smsDailyBudget } from '../../config'
import { maybeOne, tx, type Db } from '../../db'
import { fail, isUniqueViolation } from '../../errors'
import { newId } from '../../ids'
import { bump, clearLimit, consume, isLimited, tryConsume } from '../../ratelimit'
import { sendSms } from '../notifications/channels'
import { safeProviderError } from '../notifications/phone-change-notices'
import { loadActor } from './accounts'
import { revokeAssistantAccess } from '../../auth/sessions'
import { fixtureOtpCode, fixtureOtpTtlMs } from '../../fixture-otp'
import { CODE_TTL_MS, DAY, DEV_PHONE_CODE, HOUR, MAX_ATTEMPTS, RESEND_MS, countsIp, limit, requirePhone, retryAt, same, tooMany, tryPassword, wrongPassword } from './auth'

const PROOF_MS = 10 * 60_000
const WRONG_PER_DAY = 10
const SIGN_IN_CODES_PER_DAY = 10

interface CodeSent { phone: string; phoneText: string; expiresAt: Date; resendAt: Date; attemptsLeft: number }

interface UserRow { hash: string | null; phone: string | null; verified: boolean }

interface Challenge {
  sessionId: string
  fromPhone: string | null
  newPhone: string
  reauth: 'password' | 'sign_in'
  proofAt: Date | null
  stamp: string
  codeHash: string
  deliverable: boolean
  expiresAt: Date
  resendAt: Date
  attempts: number
}

const stampOf = (hash: string | null) =>
  hash ? createHmac('sha256', secret('AUTH_SECRET')).update(`phone-change-credential:${hash}`).digest('hex') : 'none'

const changeHash = (userId: string, phone: string, code: string) =>
  createHmac('sha256', secret('AUTH_SECRET')).update(`change:${userId}:${phone}:${code}`).digest('hex')

const reauthRequired = () => fail.forbidden(ERROR_REASONS.reauth_required, { reason: 'reauth_required' })
const unavailable = (retryAt: Date) => fail.unavailable(ERROR_REASONS.auth_unavailable, { reason: 'auth_unavailable', retryAt })
const phoneChanged = () => fail.conflict(ERROR_REASONS.phone_changed, { reason: 'phone_changed' })

const wrongKey = (userId: string) => `phone-change-wrong:${userId}`

async function loadUser(db: Db, userId: string, lock: 'SHARE' | 'UPDATE'): Promise<UserRow> {
  const row = await maybeOne<UserRow>(db,
    `SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1 FOR ${lock}`, [userId])
  if (!row) throw reauthRequired()
  return row
}

async function sessionProof(db: Db, sessionId: string): Promise<{ live: boolean; proofAt: Date | null }> {
  const row = await maybeOne<{ proofAt: Date | null }>(db,
    `SELECT primary_proof_at AS "proofAt" FROM auth_sessions WHERE id = $1 AND revoked_at IS NULL AND (password_reset_until IS NULL OR password_reset_until <= now())`, [sessionId])
  return { live: Boolean(row), proofAt: row?.proofAt ?? null }
}

const proofFresh = (proofAt: Date | null) => proofAt !== null && Date.now() - new Date(proofAt).getTime() <= PROOF_MS && new Date(proofAt).getTime() <= Date.now()

function codeSent(phone: string, expiresAt: Date, resendAt: Date): CodeSent {
  return { phone, phoneText: formatPhone(phone)!, expiresAt, resendAt, attemptsLeft: MAX_ATTEMPTS }
}

const SMS_TEXT = (code: string) => `Vamoverse code to change your phone number: ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this text.`

async function chargeAccountThrottles(db: Db, userId: string, sessionId: string, ip: string | null): Promise<void> {
  await limit(db, [
    ...(countsIp(ip) ? [[`phone-change:ip:${ip}`, 60] as [string, number]] : []),
    [`phone-change:user:${userId}`, 5],
    [`phone-change:user-day:${userId}`, 10, DAY],
    [`phone-change:session:${sessionId}`, 5],
  ])
}

async function gateLocked(db: Db, userId: string): Promise<void> {
  if (await isLimited(db, wrongKey(userId), WRONG_PER_DAY, DAY)) throw fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(db, wrongKey(userId), DAY) })
}

async function gateCapacity(db: Db): Promise<void> {
  if (devCodes()) return
  const budget = smsDailyBudget()
  const shared = await isLimited(db, 'sms-budget:day', budget, DAY)
  const allocation = await isLimited(db, 'sms-budget:phone-change:day', Math.max(1, Math.floor(budget / 10)), DAY)
  if (!shared && !allocation) return
  const times = [...(shared ? [await retryAt(db, 'sms-budget:day', DAY)] : []), ...(allocation ? [await retryAt(db, 'sms-budget:phone-change:day', DAY)] : [])]
  throw unavailable(new Date(Math.max(...times.map((d) => d.getTime()))))
}

async function gateResend(db: Db, phone: string): Promise<void> {
  const key = `phone-change:resend:${phone}`
  if (!(await consume(db, key, 1, RESEND_MS / 1000))) throw fail.rateLimited({ reason: 'resend_too_soon', resendAt: await retryAt(db, key, RESEND_MS / 1000) })
}

async function issue(db: Db, userId: string, phone: string, user: UserRow, base: { sessionId: string; reauth: 'password' | 'sign_in'; proofAt: Date | null; stamp: string }): Promise<{ expiresAt: Date; resendAt: Date; sendCode: string | null }> {
  const occupied = Boolean(await maybeOne(db, `SELECT 1 FROM users WHERE phone = $1 AND id <> $2 LIMIT 1`, [phone, userId]))
  const own = user.phone === phone
  const numberOk = (await tryConsume(db, `phone-change:number:${phone}`, 3, HOUR)) && (await tryConsume(db, `phone-change:number-day:${phone}`, 5, DAY))
  const bucketsOk = (await tryConsume(db, `phone-code:number:${phone}`, 5, HOUR)) && (await tryConsume(db, `phone-code:day:${phone}`, SIGN_IN_CODES_PER_DAY, DAY))
  let deliverable = !occupied && !own && numberOk && bucketsOk
  const realSend = deliverable && !devCodes()
  const budget = smsDailyBudget()
  await db.query('SAVEPOINT change_admission')
  const allocation = await tryConsume(db, realSend ? 'sms-budget:phone-change:day' : `phone-change:scratch:${userId}`, realSend ? Math.max(1, Math.floor(budget / 10)) : 2_000_000_000, DAY)
  const shared = allocation && (await tryConsume(db, realSend ? 'sms-budget:day' : `phone-change:scratch-b:${userId}`, realSend ? budget : 2_000_000_000, DAY))
  if (realSend && !(allocation && shared)) {
    await db.query('ROLLBACK TO SAVEPOINT change_admission')
    deliverable = false
  }
  await db.query('RELEASE SAVEPOINT change_admission')
  const code = devCodes() ? DEV_PHONE_CODE : String(randomInt(1_000_000)).padStart(6, '0')
  const codeHash = deliverable ? changeHash(userId, phone, code) : randomBytes(32).toString('hex')
  const now = Date.now()
  const expiresAt = new Date(now + (fixtureOtpTtlMs() ?? CODE_TTL_MS))
  const resendAt = new Date(now + RESEND_MS)
  await db.query(
    `INSERT INTO phone_change_challenges (user_id, session_id, from_phone, new_phone, reauth, proof_at, credential_stamp, code_hash, deliverable, expires_at, resend_at, attempts)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0)
     ON CONFLICT (user_id) DO UPDATE SET session_id = $2, from_phone = $3, new_phone = $4, reauth = $5, proof_at = $6, credential_stamp = $7, code_hash = $8,
       deliverable = $9, expires_at = $10, resend_at = $11, attempts = 0, created_at = now()`,
    [userId, base.sessionId, user.phone, phone, base.reauth, base.proofAt, base.stamp, codeHash, deliverable, expiresAt, resendAt])
  return { expiresAt, resendAt, sendCode: realSend && deliverable ? code : null }
}

async function dispatch(db: Db, userId: string, phone: string, sendCode: string | null): Promise<void> {
  if (!sendCode) return
  const deliver = async () => {
    try {
      if (!(await sendSms(phone, SMS_TEXT(sendCode)))) logger.error('phone_change.sms_not_sent', { userId })
    } catch (error) {
      logger.error('phone_change.sms_failed', { userId, reason: safeProviderError(error) })
    }
  }
  try {
    after(deliver)
  } catch (error) {
    logger.error('phone_change.after_unavailable', { userId, reason: safeProviderError(error) })
    await db.query(`DELETE FROM phone_change_challenges WHERE user_id = $1`, [userId])
    throw unavailable(await retryAt(db, `phone-change:resend:${phone}`, RESEND_MS / 1000))
  }
}

interface Ctx { actor: { userId: string }; db: Db; ip: string | null; authSessionKey?: string | null }

export async function changePhoneStart(ctx: Ctx, input: { phone: string; currentPassword?: string | null }): Promise<CodeSent> {
  const { db, actor } = ctx
  const sessionId = ctx.authSessionKey
  if (!sessionId) throw reauthRequired()
  const phone = requirePhone(input.phone)
  await gateLocked(db, actor.userId)
  await gateCapacity(db)
  await chargeAccountThrottles(db, actor.userId, sessionId, ctx.ip)
  const pre = await maybeOne<UserRow>(db, `SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1`, [actor.userId])
  if (!pre) throw reauthRequired()
  let reauth: 'password' | 'sign_in'
  let proofAt: Date | null = null
  if (pre.hash) {
    reauth = 'password'
    if (!input.currentPassword) throw fail.badRequest(AUTH_COPY.currentPasswordNeeded, { reason: 'current_password_required', field: 'currentPassword' })
    const [hour, day] = [await bump(db, `phone-change:pw:${actor.userId}`, HOUR), await bump(db, `phone-change:pw-day:${actor.userId}`, DAY)]
    if (hour > 10) await tooMany(db, `phone-change:pw:${actor.userId}`, HOUR)
    if (day > 30) await tooMany(db, `phone-change:pw-day:${actor.userId}`, DAY)
    const tried = await tryPassword(db, pre.phone ?? actor.userId, input.currentPassword, pre.hash)
    if (!tried.ok) throw wrongPassword(tried.left, 'currentPassword')
  } else {
    reauth = 'sign_in'
    const proof = await sessionProof(db, sessionId)
    if (!proof.live || !proofFresh(proof.proofAt)) throw reauthRequired()
    proofAt = proof.proofAt
  }
  await gateResend(db, phone)
  const out = await tx(async (t) => {
    const user = await loadUser(t, actor.userId, 'SHARE')
    if (!user.verified) throw reauthRequired()
    if (stampOf(user.hash) !== stampOf(pre.hash)) throw reauthRequired()
    if (reauth === 'sign_in') {
      const proof = await sessionProof(t, sessionId)
      if (!proof.live || !proofFresh(proof.proofAt)) throw reauthRequired()
      proofAt = proof.proofAt
    }
    return issue(t, actor.userId, phone, user, { sessionId, reauth, proofAt, stamp: stampOf(user.hash) })
  })
  await dispatch(db, actor.userId, phone, out.sendCode)
  return codeSent(phone, out.expiresAt, out.resendAt)
}

export async function changePhoneResend(ctx: Ctx, input: { phone: string }): Promise<CodeSent> {
  const { db, actor } = ctx
  const sessionId = ctx.authSessionKey
  if (!sessionId) throw reauthRequired()
  const phone = requirePhone(input.phone)
  await gateLocked(db, actor.userId)
  await gateCapacity(db)
  await chargeAccountThrottles(db, actor.userId, sessionId, ctx.ip)
  await gateResend(db, phone)
  const out = await tx(async (t) => {
    const user = await loadUser(t, actor.userId, 'SHARE')
    const ch = await maybeOne<{ sessionId: string; newPhone: string; reauth: 'password' | 'sign_in'; proofAt: Date | null; stamp: string; expiresAt: Date; resendAt: Date }>(t,
      `SELECT session_id AS "sessionId", new_phone AS "newPhone", reauth, proof_at AS "proofAt", credential_stamp AS stamp, expires_at AS "expiresAt", resend_at AS "resendAt"
       FROM phone_change_challenges WHERE user_id = $1 FOR UPDATE`, [actor.userId])
    if (!ch || ch.newPhone !== phone || new Date(ch.expiresAt).getTime() <= Date.now()) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
    if (ch.sessionId !== sessionId || stampOf(user.hash) !== ch.stamp || !user.verified) throw reauthRequired()
    if (new Date(ch.resendAt).getTime() > Date.now()) throw fail.rateLimited({ reason: 'resend_too_soon', resendAt: ch.resendAt })
    if (ch.reauth === 'sign_in') {
      const proof = await sessionProof(t, sessionId)
      if (!proof.live || !proofFresh(proof.proofAt) || !ch.proofAt || new Date(proof.proofAt!).getTime() !== new Date(ch.proofAt).getTime()) throw reauthRequired()
    }
    return issue(t, actor.userId, phone, user, { sessionId, reauth: ch.reauth, proofAt: ch.proofAt, stamp: ch.stamp })
  })
  await dispatch(db, actor.userId, phone, out.sendCode)
  return codeSent(phone, out.expiresAt, out.resendAt)
}

type Failure = { error: Error }

export async function changePhoneVerify(ctx: Ctx, input: { phone: string; code: string }): Promise<{ actor: unknown; phone: string; phoneText: string }> {
  const { db, actor } = ctx
  const sessionId = ctx.authSessionKey
  if (!sessionId) throw reauthRequired()
  const phone = requirePhone(input.phone)
  if (await isLimited(db, wrongKey(actor.userId), WRONG_PER_DAY, DAY)) {
    throw fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(db, wrongKey(actor.userId), DAY) })
  }
  const outcome = await tx<Failure | { swapped: { from: string } }>(async (t) => {
    const user = await loadUser(t, actor.userId, 'UPDATE')
    const ch = await maybeOne<Challenge & { codeHashRaw: string }>(t,
      `SELECT session_id AS "sessionId", from_phone AS "fromPhone", new_phone AS "newPhone", reauth, proof_at AS "proofAt", credential_stamp AS stamp, code_hash AS "codeHash",
         deliverable, expires_at AS "expiresAt", resend_at AS "resendAt", attempts, code_hash AS "codeHashRaw"
       FROM phone_change_challenges WHERE user_id = $1 FOR UPDATE`, [actor.userId])
    const drop = () => t.query(`DELETE FROM phone_change_challenges WHERE user_id = $1`, [actor.userId])
    if (!ch || ch.newPhone !== phone) return { error: fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' }) }
    if (new Date(ch.expiresAt).getTime() <= Date.now()) return { error: fail.badRequest(ERROR_REASONS.code_expired, { reason: 'code_expired' }) }
    if (ch.attempts >= MAX_ATTEMPTS) return { error: fail.badRequest(ERROR_REASONS.too_many_attempts, { reason: 'too_many_attempts' }) }
    const session = await sessionProof(t, sessionId)
    if (ch.sessionId !== sessionId || !session.live) { await drop(); return { error: reauthRequired() } }
    if ((user.phone ?? null) !== (ch.fromPhone ?? null) || (ch.fromPhone !== null && !user.verified)) { await drop(); return { error: phoneChanged() } }
    if (stampOf(user.hash) !== ch.stamp) { await drop(); return { error: reauthRequired() } }
    if (ch.reauth === 'sign_in' && (!proofFresh(session.proofAt) || !ch.proofAt || new Date(session.proofAt!).getTime() !== new Date(ch.proofAt).getTime())) { await drop(); return { error: reauthRequired() } }
    const attempts = ch.attempts + 1
    await t.query(`UPDATE phone_change_challenges SET attempts = $2 WHERE user_id = $1`, [actor.userId, attempts])
    const given = changeHash(actor.userId, phone, input.code.trim())
    const codeMatches = same(given, ch.codeHash)
    const fixture = fixtureOtpCode()
    const matches = (ch.deliverable && codeMatches) || (fixture !== null && input.code.trim() === fixture)
    let swapped = false
    if (matches) {
      await t.query('SAVEPOINT change_swap')
      try {
        const rows = await t.query(`UPDATE users SET phone = $2, phone_verified_at = now(), updated_at = now() WHERE id = $1 AND phone IS NOT DISTINCT FROM $3 RETURNING id`, [actor.userId, phone, ch.fromPhone])
        if (!rows.length) { await t.query('ROLLBACK TO SAVEPOINT change_swap'); await drop(); return { error: phoneChanged() } }
        swapped = true
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
        await t.query('ROLLBACK TO SAVEPOINT change_swap')
      }
      await t.query('RELEASE SAVEPOINT change_swap')
    }
    if (!swapped) {
      const tries = await bump(t, wrongKey(actor.userId), DAY)
      if (tries >= WRONG_PER_DAY) {
        await drop()
        return { error: fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(t, wrongKey(actor.userId), DAY) }) }
      }
      const attemptsLeft = Math.max(0, MAX_ATTEMPTS - attempts)
      return { error: fail.badRequest(attemptsLeft ? ERROR_REASONS.code_wrong : ERROR_REASONS.too_many_attempts, { reason: attemptsLeft ? 'code_wrong' : 'too_many_attempts', attemptsLeft, field: 'code' }) }
    }
    await drop()
    await clearLimit(t, wrongKey(actor.userId))
    const email = await maybeOne<{ email: string | null }>(t, `SELECT email FROM users WHERE id = $1`, [actor.userId])
    const prevEmail = email?.email && !/@invalid$/i.test(email.email) ? email.email : null
    const last4 = phone.slice(-4)
    if (ch.fromPhone) {
      await t.query(
        `INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, sms_status, email_status) VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
        [newId('pcn'), actor.userId, ch.fromPhone, prevEmail, last4, prevEmail ? 'pending' : 'skipped'])
    }
    await t.query(`UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2`, [actor.userId, sessionId])
    await t.query(`DELETE FROM devices WHERE user_id = $1 AND registration_session IS DISTINCT FROM $2`, [actor.userId, sessionId])
    return { swapped: { from: ch.fromPhone ?? '' } }
  })
  if ('error' in outcome) throw outcome.error
  // Phone change pivots the account identity: assistants disconnect even
  // though this session stays live (never on plain sign-out).
  await revokeAssistantAccess(db, actor.userId)
  logger.info('account.phone_changed', { userId: actor.userId, sessionId })
  const fresh = (await loadActor(db, actor.userId))!
  return { actor: fresh, phone, phoneText: formatPhone(phone)! }
}

export const phoneChangeCommands = {
  'account.changePhoneStart': command({
    summary: 'Start changing your verified mobile number: send a code to the new number. Needs your current password (if you have one) or a sign-in on this device in the last 10 minutes. Same answer for every number; delivery is not confirmed.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: z.object({ phone: z.string().max(40), currentPassword: z.string().max(200).nullish() }),
    run: (ctx, input) => changePhoneStart(ctx, input),
  }),
  'account.changePhoneResend': command({
    summary: 'Send a new code to the same new number for the change you started on this device. No password again; limited like Start.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: z.object({ phone: z.string().max(40) }),
    run: (ctx, input) => changePhoneResend(ctx, input),
  }),
  'account.changePhoneVerify': command({
    summary: 'Finish changing your mobile number with the 6-digit code. This device stays signed in; your other devices are signed out; the previous number and email are notified.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ phone: z.string().max(40), code: z.string().trim().regex(/^\d{6}$/) }),
    run: (ctx, input) => changePhoneVerify(ctx, input),
  }),
}
