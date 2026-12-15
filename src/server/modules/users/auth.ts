import { createHmac, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'crypto'
import { after } from 'next/server'
import { logger } from '@/lib/logger'
import { PHONE_NOT_SUPPORTED, formatPhone, toNorthAmericanPhone } from '@/lib/phone'
import { AUTH_COPY, ERROR_REASONS } from '@/lib/format'
import { devCodes, devToolsEnabled, secret, smsDailyBudget } from '../../config'
import { fixtureOtpCode, fixtureOtpTtlMs } from '../../fixture-otp'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { bump, clearLimit, consume, isLimited } from '../../ratelimit'
import { createSession, revokeSession, revokeUserSessions, rotateSession, resettingPassword, takePasswordReset, type AuthSession, type SessionKind } from '../../auth/sessions'
import { sendSms } from '../notifications/channels'
import { ensureActor, loadActor, normalizePhone, type Actor, type NextStep } from './accounts'

export type { AuthSession } from '../../auth/sessions'

export const CODE_TTL_MS = 10 * 60_000
export const RESEND_MS = 30_000
export const MAX_ATTEMPTS = 5
const MAX_WRONG_PASSWORDS = 10
const MAX_WRONG_PASSWORDS_PER_DAY = 30
const MAX_WRONG_CODES_PER_DAY = 10
const MAX_CODES_PER_DAY = 10
export const HOUR = 3600
export const DAY = 86_400
const RESET_WINDOW_MS = 15 * 60_000
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', '12345678', '123456789', '1234567890', '0123456789',
  '87654321', '11111111', '00000000', '12341234', '11223344', '12121212', 'qwertyui', 'qwertyuiop', 'qwerty123', 'qwerty12', '1q2w3e4r',
  '1qaz2wsx', 'asdfghjk', 'asdfasdf', 'zxcvbnm1', 'abcd1234', 'abc12345', 'abcdefgh', 'iloveyou', 'iloveyou1', 'sunshine', 'princess',
  'football', 'baseball', 'superman', 'trustno1', 'welcome1', 'welcome123', 'letmein1', 'whatever', 'starwars', 'computer', 'michelle',
  'jennifer', 'charlie1', 'mustang1', 'shadow12', 'master12', 'dragon12', 'monkey12', 'changeme', 'tennis12', 'tennis123', 'tennisball',
  'vamoverse', 'vamoverse1', 'vamoverse123',
])
export const DEV_PHONE_CODE = '000000'
export const DEV_PASSWORD = 'vamoverse-dev'
const MIN_PASSWORD = 8
const SCRYPT = { N: 16384, r: 8, p: 1 }

type CodePurpose = 'signUp' | 'signIn' | 'resetPassword'
export interface CodeSent { phone: string; phoneText: string; expiresAt: Date; resendAt: Date; attemptsLeft: number }
export interface Started { phone: string; phoneText: string; step: 'password' | 'code'; code: CodeSent | null }
export interface SignedIn { session: AuthSession; next: NextStep; actor: Actor }
interface Device { client?: SessionKind; userAgent?: string | null }

export function requirePhone(raw: string): string {
  let phone: string | null
  try { phone = normalizePhone(raw) } catch { phone = null }
  if (!phone) throw fail.badRequest(ERROR_REASONS.invalid_phone, { reason: 'invalid_phone', field: 'phone' })
  if (!toNorthAmericanPhone(phone)) throw fail.badRequest(PHONE_NOT_SUPPORTED, { reason: 'phone_not_supported', field: 'phone' })
  return phone
}

const codeHash = (phone: string, purpose: CodePurpose, code: string) =>
  createHmac('sha256', secret('AUTH_SECRET')).update(`${phone}:${purpose}:${code}`).digest('hex')

export function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function scrypt(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password, salt, 32, options, (error, key) => (error ? reject(error) : resolve(key))))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await scrypt(password, salt, SCRYPT)
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$')
}

export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const given = await scrypt(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p) })
  return same(given.toString('base64'), hash)
}

let noAccountHash: Promise<string> | null = null

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD) throw fail.badRequest(ERROR_REASONS.weak_password, { reason: 'weak_password', field: 'password' })
  if (COMMON_PASSWORDS.has(password.toLowerCase()) || /^(.)\1+$/.test(password)) throw fail.badRequest(ERROR_REASONS.common_password, { reason: 'common_password', field: 'password' })
}

const wrongCodesKey = (phone: string) => `auth-code:wrong:${phone}`
export const codeLocked = async (db: Db, phone: string) => fail.rateLimited({ reason: 'code_locked', retryAt: await retryAt(db, wrongCodesKey(phone), DAY) })

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
export const countsIp = (ip: string | null): ip is string => Boolean(ip) && !(devToolsEnabled() && LOOPBACK.has(ip!))

export async function retryAt(db: Db, key: string, windowSeconds: number): Promise<Date> {
  const row = await maybeOne<{ start: Date }>(db, `SELECT window_start AS start FROM rate_limits WHERE key = $1`, [key])
  return new Date((row ? new Date(row.start).getTime() : Date.now()) + windowSeconds * 1000)
}

function waitText(until: Date): string {
  const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000))
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  const hours = Math.ceil(minutes / 60)
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

export async function tooMany(db: Db, key: string, windowSeconds: number): Promise<never> {
  const at = await retryAt(db, key, windowSeconds)
  throw fail.rateLimited({ reason: 'rate_limited', retryAt: at }, AUTH_COPY.tryAgainIn.replace('{wait}', waitText(at)))
}

export async function withinTextBudget(db: Db): Promise<boolean> {
  const budget = smsDailyBudget()
  const used = await bump(db, 'sms-budget:day', DAY)
  if (used === Math.ceil(budget * 0.8)) logger.error('auth.sms_budget_80', { used, budget })
  if (used === budget + 1) logger.error('auth.sms_budget_reached', { budget })
  return used <= budget
}

export async function withinInviteTextBudget(db: Db): Promise<boolean> {
  if ((await bump(db, 'sms-budget:invites:day', DAY)) > Math.floor(smsDailyBudget() / 2)) return false
  return withinTextBudget(db)
}

async function spendTextBudget(db: Db): Promise<void> {
  if (!(await withinTextBudget(db))) throw fail.unavailable(ERROR_REASONS.auth_unavailable, { reason: 'auth_unavailable' })
}

async function accountFor(db: Db, phone: string): Promise<{ id: string; hasPassword: boolean } | null> {
  return maybeOne(db, `SELECT id, password_set_at IS NOT NULL AS "hasPassword" FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL`, [phone])
}

async function textCode(phone: string, code: string): Promise<void> {
  let sent = false
  try {
    sent = await sendSms(phone, `Your Vamoverse code is ${code}. It expires in 10 minutes.`)
  } catch (error) {
    logger.error('auth.sms_failed', { error })
  }
  if (!sent) throw fail.unavailable(ERROR_REASONS.auth_unavailable, { reason: 'auth_unavailable' })
}

export async function limit(db: Db, keys: [string, number, number?][]): Promise<void> {
  for (const [key, max, window = HOUR] of keys) {
    if (!(await consume(db, key, max, window))) await tooMany(db, key, window)
  }
}

async function issueCode(db: Db, phone: string, purpose: CodePurpose, ip: string | null): Promise<CodeSent> {
  const live = await maybeOne<{ resendAt: Date }>(db, `SELECT resend_at AS "resendAt" FROM auth_codes WHERE phone = $1`, [phone])
  if (live && new Date(live.resendAt).getTime() > Date.now()) throw fail.rateLimited({ reason: 'resend_too_soon', resendAt: live.resendAt })
  if (await isLimited(db, wrongCodesKey(phone), MAX_WRONG_CODES_PER_DAY, DAY)) throw await codeLocked(db, phone)
  await limit(db, [...(countsIp(ip) ? [[`phone-code:ip:${ip}`, 60] as [string, number]] : []), [`phone-code:number:${phone}`, 5], [`phone-code:day:${phone}`, MAX_CODES_PER_DAY, DAY]])
  const code = devCodes() ? DEV_PHONE_CODE : String(randomInt(1_000_000)).padStart(6, '0')
  if (!devCodes()) {
    await spendTextBudget(db)
    await textCode(phone, code)
  }
  const now = Date.now()
  const expiresAt = new Date(now + (fixtureOtpTtlMs() ?? CODE_TTL_MS))
  const resendAt = new Date(now + RESEND_MS)
  await db.query(
    `INSERT INTO auth_codes (phone, purpose, code_hash, expires_at, resend_at, attempts, created_at) VALUES ($1, $2, $3, $4, $5, 0, now())
     ON CONFLICT (phone) DO UPDATE SET purpose = $2, code_hash = $3, expires_at = $4, resend_at = $5, attempts = 0, created_at = now()`,
    [phone, purpose, codeHash(phone, purpose, code), expiresAt, resendAt])
  return { phone, phoneText: formatPhone(phone)!, expiresAt, resendAt, attemptsLeft: MAX_ATTEMPTS }
}

export async function startSignIn(db: Db, rawPhone: string, ip: string | null): Promise<Started> {
  const phone = requirePhone(rawPhone)
  if (countsIp(ip)) await limit(db, [[`auth-start:ip:${ip}`, 120]])
  const account = await accountFor(db, phone)
  if (account?.hasPassword) return { phone, phoneText: formatPhone(phone)!, step: 'password', code: null }
  return { phone, phoneText: formatPhone(phone)!, step: 'code', code: await issueCode(db, phone, account ? 'signIn' : 'signUp', ip) }
}

export type Intent = 'signUp' | 'signIn' | 'resetPassword'
export interface Completion { completionToken: string; expiresAt: Date }

const COMPLETION_MS = 10 * 60_000
const INTENT_TEXT: Record<Intent, (code: string) => string> = {
  signUp: (code) => `Vamoverse sign-up code: ${code}. It expires in 10 minutes.`,
  signIn: (code) => `Vamoverse sign-in code: ${code}. It expires in 10 minutes.`,
  resetPassword: (code) => `Vamoverse password reset code: ${code}. It expires in 10 minutes. If you didn't ask for it, ignore this text.`,
}

const intentHash = (phone: string, intent: Intent, code: string) =>
  createHmac('sha256', secret('AUTH_SECRET')).update(`${phone}:${intent}:v2:${code}`).digest('hex')

const completionKey = () => createHmac('sha256', secret('AUTH_SECRET')).update('vamoverse:signup-complete:key').digest()

function mintCompletion(phone: string): Completion {
  const issuedAt = Date.now()
  const claims = { p: phone, i: issuedAt, e: issuedAt + COMPLETION_MS, n: randomBytes(16).toString('hex') }
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const mac = createHmac('sha256', completionKey()).update(body).digest('base64url')
  return { completionToken: `${body}.${mac}`, expiresAt: new Date(claims.e) }
}

function readCompletion(token: string): { phone: string; nonce: string } | null {
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const body = token.slice(0, dot)
  if (!same(token.slice(dot + 1), createHmac('sha256', completionKey()).update(body).digest('base64url'))) return null
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { p?: unknown; e?: unknown; n?: unknown }
    if (typeof claims.p !== 'string' || typeof claims.e !== 'number' || typeof claims.n !== 'string' || !/^[0-9a-f]{32}$/.test(claims.n)) return null
    return claims.e > Date.now() ? { phone: claims.p, nonce: claims.n } : null
  } catch {
    return null
  }
}

const resendKey = (intent: Intent, phone: string) => `intent-resend:${intent}:${phone}`

export async function sendIntentCode(db: Db, rawPhone: string, intent: Intent, ip: string | null): Promise<CodeSent> {
  const phone = requirePhone(rawPhone)
  if (!devCodes() && (await isLimited(db, 'sms-budget:day', smsDailyBudget(), DAY))) throw fail.unavailable(ERROR_REASONS.auth_unavailable, { reason: 'auth_unavailable' })
  if (!(await consume(db, resendKey(intent, phone), 1, RESEND_MS / 1000))) throw fail.rateLimited({ reason: 'resend_too_soon', resendAt: await retryAt(db, resendKey(intent, phone), RESEND_MS / 1000) })
  if (await isLimited(db, wrongCodesKey(phone), MAX_WRONG_CODES_PER_DAY, DAY)) throw await codeLocked(db, phone)
  await limit(db, [...(countsIp(ip) ? [[`phone-code:ip:${ip}`, 60] as [string, number]] : []), [`phone-code:number:${phone}`, 5], [`phone-code:day:${phone}`, MAX_CODES_PER_DAY, DAY]])
  const account = await accountFor(db, phone)
  const eligible = intent === 'signUp' ? !account : Boolean(account)
  const code = devCodes() ? DEV_PHONE_CODE : String(randomInt(1_000_000)).padStart(6, '0')
  const now = Date.now()
  const expiresAt = new Date(now + (fixtureOtpTtlMs() ?? CODE_TTL_MS))
  const resendAt = new Date(now + RESEND_MS)
  await db.query(
    `INSERT INTO auth_codes (phone, purpose, code_hash, expires_at, resend_at, attempts, created_at) VALUES ($1, $2, $3, $4, $5, 0, now())
     ON CONFLICT (phone) DO UPDATE SET purpose = $2, code_hash = $3, expires_at = $4, resend_at = $5, attempts = 0, created_at = now()`,
    [phone, intent, eligible ? intentHash(phone, intent, code) : randomBytes(32).toString('hex'), expiresAt, resendAt])
  const deliver = async () => {
    if (!eligible || devCodes()) return
    if (!(await withinTextBudget(db))) {
      logger.error('auth.sms_failed', { reason: 'budget' })
      return
    }
    try {
      if (!(await sendSms(phone, INTENT_TEXT[intent](code)))) logger.error('auth.sms_failed', { reason: 'not_sent' })
    } catch (error) {
      logger.error('auth.sms_failed', { error })
    }
  }
  try {
    after(deliver)
  } catch (error) {
    logger.error('auth.after_unavailable', { error })
    throw fail.unavailable(ERROR_REASONS.auth_unavailable, { reason: 'auth_unavailable' })
  }
  return { phone, phoneText: formatPhone(phone)!, expiresAt, resendAt, attemptsLeft: MAX_ATTEMPTS }
}

export type IntentVerified = (SignedIn & { completionToken?: undefined; expiresAt?: undefined }) | { completionToken: string; expiresAt: Date; session?: undefined; next?: undefined }

export async function verifyIntentCode(db: Db, rawPhone: string, rawCode: string, intent: Intent, device: Device = {}): Promise<IntentVerified> {
  const phone = requirePhone(rawPhone)
  const code = rawCode.trim()
  if (await isLimited(db, wrongCodesKey(phone), MAX_WRONG_CODES_PER_DAY, DAY)) throw await codeLocked(db, phone)
  const fixture = fixtureOtpCode()
  const fixtureAccept = fixture !== null && code === fixture
  const [claimed] = await db.query<{ codeHash: string; attempts: number }>(
    `UPDATE auth_codes SET attempts = attempts + 1 WHERE phone = $1 AND purpose = $3 AND attempts < $2 AND expires_at > now()
     RETURNING code_hash AS "codeHash", attempts`, [phone, MAX_ATTEMPTS, intent])
  if (!claimed && !fixtureAccept) {
    const row = await maybeOne<{ attempts: number }>(db, `SELECT attempts FROM auth_codes WHERE phone = $1 AND purpose = $2`, [phone, intent])
    if (!row) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
    if (row.attempts >= MAX_ATTEMPTS) throw fail.badRequest(ERROR_REASONS.too_many_attempts, { reason: 'too_many_attempts' })
    throw fail.badRequest(ERROR_REASONS.code_expired, { reason: 'code_expired' })
  }
  const tries = await bump(db, wrongCodesKey(phone), DAY)
  if (tries > MAX_WRONG_CODES_PER_DAY) throw await codeLocked(db, phone)
  if (!fixtureAccept && claimed && !same(claimed.codeHash, intentHash(phone, intent, code))) {
    if (tries >= MAX_WRONG_CODES_PER_DAY) {
      await db.query(`DELETE FROM auth_codes WHERE phone = $1`, [phone])
      throw await codeLocked(db, phone)
    }
    const attemptsLeft = Math.max(0, MAX_ATTEMPTS - claimed.attempts)
    throw fail.badRequest(attemptsLeft ? ERROR_REASONS.code_wrong : ERROR_REASONS.too_many_attempts, { reason: attemptsLeft ? 'code_wrong' : 'too_many_attempts', attemptsLeft, field: 'code' })
  }
  if (claimed) {
    const consumed = await db.query(`DELETE FROM auth_codes WHERE phone = $1 AND attempts = $2 AND purpose = $3 RETURNING phone`, [phone, claimed.attempts, intent])
    if (!consumed.length) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
  }
  await clearLimit(db, wrongCodesKey(phone))
  const account = await accountFor(db, phone)
  if (intent === 'signUp') {
    if (account && !fixtureAccept) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
    return mintCompletion(phone)
  }
  if (!account && !fixtureAccept) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
  return finish(db, account?.id ?? newId('usr'), phone, intent, device)
}

const signUpUnavailable = () => fail.conflict('That didn’t work. Sign in with your number, or start again.', { reason: 'sign_up_unavailable' })

export async function completeSignUp(db: Db, completionToken: string, displayName: string, password: string, ip: string | null, device: Device = {}): Promise<SignedIn> {
  const claims = readCompletion(completionToken)
  if (!claims) throw fail.badRequest(ERROR_REASONS.code_expired, { reason: 'code_expired' })
  checkPassword(password)
  await limit(db, [...(countsIp(ip) ? [[`signup-complete:ip:${ip}`, 30] as [string, number]] : []), [`signup-complete:phone:${claims.phone}`, 10]])
  const hash = await hashPassword(password)
  const phone = claims.phone
  try {
    return await tx(async (t) => {
      await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`signup-complete:${phone}`])
      if (!(await consume(t, `signup-complete:nonce:${claims.nonce}`, 1, COMPLETION_MS / 1000))) throw signUpUnavailable()
      if (await maybeOne(t, `SELECT 1 FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL`, [phone])) throw signUpUnavailable()
      await t.query(`UPDATE users SET phone = NULL, email = COALESCE(email, 'released+' || id || '@invalid'), updated_at = now() WHERE phone = $1 AND phone_verified_at IS NULL`, [phone])
      const id = newId('usr')
      await ensureActor(t, { id, phone, name: displayName, phoneConfirmed: true })
      await t.query(`UPDATE users SET password_hash = $2, password_set_at = now(), updated_at = now() WHERE id = $1`, [id, hash])
      const actor = (await loadActor(t, id))!
      const session = await createSession(t, id, device.client ?? 'app', { userAgent: device.userAgent })
      return { session, next: actor.next, actor }
    })
  } catch (error) {
    if (error instanceof Error && 'details' in error && (error as { details?: { reason?: string } }).details?.reason === 'identity_conflict') throw signUpUnavailable()
    throw error
  }
}

const resetRequired = () => fail.forbidden('Start from Forgot password to set a new password.', { reason: 'reset_required' })

export async function completeReset(db: Db, actor: Actor, token: string | null, password: string, device: Device = {}): Promise<SignedIn> {
  if (!(await resettingPassword(db, token))) throw resetRequired()
  checkPassword(password)
  const hash = await hashPassword(password)
  return tx(async (t) => {
    if (!(await takePasswordReset(t, token))) throw resetRequired()
    await t.query(`UPDATE users SET password_hash = $2, password_set_at = now(), updated_at = now() WHERE id = $1`, [actor.userId, hash])
    await revokeUserSessions(t, actor.userId, null, true)
    const fresh = (await loadActor(t, actor.userId))!
    const session = await createSession(t, actor.userId, device.client ?? 'app', { userAgent: device.userAgent })
    return { session, next: fresh.next, actor: fresh }
  })
}

export async function sendCode(db: Db, rawPhone: string, purpose: 'signIn' | 'resetPassword', ip: string | null): Promise<CodeSent> {
  const phone = requirePhone(rawPhone)
  if (!(await accountFor(db, phone))) throw fail.badRequest(ERROR_REASONS.no_account, { reason: 'no_account', field: 'phone' })
  return issueCode(db, phone, purpose, ip)
}

async function finish(db: Db, userId: string, phone: string, purpose: CodePurpose | null, device: Device): Promise<SignedIn> {
  const actor = await ensureActor(db, { id: userId, phone, phoneConfirmed: true })
  const fresh = (await loadActor(db, actor.userId))!
  const next: NextStep = purpose === 'resetPassword' || purpose === 'signUp' ? 'setPassword' : fresh.next
  const passwordResetUntil = purpose === 'resetPassword' ? new Date(Date.now() + RESET_WINDOW_MS) : undefined
  const session = await createSession(db, fresh.userId, device.client ?? 'app', { userAgent: device.userAgent, passwordResetUntil, ...(purpose === 'resetPassword' ? {} : { primaryProof: true as const }) })
  if (purpose === 'resetPassword') await revokeUserSessions(db, fresh.userId, session.token, true)
  return { session, next, actor: fresh }
}

export async function verifyCode(db: Db, rawPhone: string, rawCode: string, device: Device = {}): Promise<SignedIn> {
  const phone = requirePhone(rawPhone)
  const code = rawCode.trim()
  if (await isLimited(db, wrongCodesKey(phone), MAX_WRONG_CODES_PER_DAY, DAY)) throw await codeLocked(db, phone)
  const fixture = fixtureOtpCode()
  const fixtureAccept = fixture !== null && code === fixture
  const [claimed] = await db.query<{ purpose: CodePurpose; codeHash: string; attempts: number }>(
    `UPDATE auth_codes SET attempts = attempts + 1 WHERE phone = $1 AND attempts < $2 AND expires_at > now()
     RETURNING purpose, code_hash AS "codeHash", attempts`, [phone, MAX_ATTEMPTS])
  if (!claimed && !fixtureAccept) {
    const row = await maybeOne<{ attempts: number }>(db, `SELECT attempts FROM auth_codes WHERE phone = $1`, [phone])
    if (!row) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
    if (row.attempts >= MAX_ATTEMPTS) throw fail.badRequest(ERROR_REASONS.too_many_attempts, { reason: 'too_many_attempts' })
    throw fail.badRequest(ERROR_REASONS.code_expired, { reason: 'code_expired' })
  }
  const tries = await bump(db, wrongCodesKey(phone), DAY)
  if (tries > MAX_WRONG_CODES_PER_DAY) throw await codeLocked(db, phone)
  if (!fixtureAccept && claimed && !same(claimed.codeHash, codeHash(phone, claimed.purpose, code))) {
    if (tries >= MAX_WRONG_CODES_PER_DAY) {
      await db.query(`DELETE FROM auth_codes WHERE phone = $1`, [phone])
      throw await codeLocked(db, phone)
    }
    const attemptsLeft = Math.max(0, MAX_ATTEMPTS - claimed.attempts)
    throw fail.badRequest(attemptsLeft ? ERROR_REASONS.code_wrong : ERROR_REASONS.too_many_attempts, { reason: attemptsLeft ? 'code_wrong' : 'too_many_attempts', attemptsLeft, field: 'code' })
  }
  if (claimed) {
    const consumed = await db.query(`DELETE FROM auth_codes WHERE phone = $1 AND attempts = $2 RETURNING phone`, [phone, claimed.attempts])
    if (!consumed.length) throw fail.badRequest(ERROR_REASONS.no_code, { reason: 'no_code' })
  }
  await clearLimit(db, wrongCodesKey(phone))
  const purpose = claimed?.purpose
    ?? (await maybeOne<{ purpose: CodePurpose }>(db, `SELECT purpose FROM auth_codes WHERE phone = $1`, [phone]))?.purpose
    ?? 'signIn'
  const userId = (await accountFor(db, phone))?.id ?? newId('usr')
  return finish(db, userId, phone, purpose, device)
}

export async function tryPassword(db: Db, key: string, password: string, stored: string | null): Promise<{ ok: boolean; left: number }> {
  const wrongKey = `auth-password:wrong:${key}`
  const wrongDayKey = `auth-password:wrong-day:${key}`
  const [hour, day] = [await bump(db, wrongKey, HOUR), await bump(db, wrongDayKey, DAY)]
  if (hour > MAX_WRONG_PASSWORDS) await tooMany(db, wrongKey, HOUR)
  if (day > MAX_WRONG_PASSWORDS_PER_DAY) await tooMany(db, wrongDayKey, DAY)
  const matches = await passwordMatches(password, stored ?? (await (noAccountHash ??= hashPassword(randomBytes(16).toString('hex')))))
  if (!stored || !matches) return { ok: false, left: MAX_WRONG_PASSWORDS - hour }
  await clearLimit(db, wrongKey)
  await clearLimit(db, wrongDayKey)
  return { ok: true, left: MAX_WRONG_PASSWORDS }
}

export function wrongPassword(left: number, field?: string) {
  const warn = left <= 3 ? ` ${AUTH_COPY.triesLeft.replace('{n}', String(left)).replace('{tries}', left === 1 ? 'try' : 'tries')}` : ''
  return fail.badRequest(`${field === 'currentPassword' ? AUTH_COPY.currentPasswordWrong : ERROR_REASONS.wrong_password}${warn}`, { reason: 'wrong_password', attemptsLeft: left, ...(field ? { field } : {}) })
}

export async function signInWithPassword(db: Db, rawPhone: string, password: string, ip: string | null, device: Device = {}): Promise<SignedIn> {
  const phone = requirePhone(rawPhone)
  if (countsIp(ip)) await limit(db, [[`auth-password:ip:${ip}`, 120]])
  const row = await maybeOne<{ id: string; hash: string | null }>(db,
    `SELECT id, password_hash AS hash FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL`, [phone])
  const tried = await tryPassword(db, phone, password, row?.hash ?? null)
  if (!tried.ok) throw wrongPassword(tried.left)
  return finish(db, row!.id, phone, null, device)
}

export async function setPassword(db: Db, actor: Actor, password: string, keepToken: string | null = null, currentPassword?: string | null): Promise<{ next: NextStep; actor: Actor }> {
  checkPassword(password)
  const row = await maybeOne<{ hash: string | null; phone: string | null }>(db, `SELECT password_hash AS hash, phone FROM users WHERE id = $1`, [actor.userId])
  const resetting = await resettingPassword(db, keepToken)
  if (row?.hash && !resetting) {
    if (!currentPassword) throw fail.badRequest(AUTH_COPY.currentPasswordNeeded, { reason: 'current_password_required', field: 'currentPassword' })
    const tried = await tryPassword(db, row.phone ?? actor.userId, currentPassword, row.hash)
    if (!tried.ok) throw wrongPassword(tried.left, 'currentPassword')
  }
  const hash = await hashPassword(password)
  await tx(async (t) => {
    if (resetting && !(await takePasswordReset(t, keepToken))) throw fail.badRequest(AUTH_COPY.currentPasswordNeeded, { reason: 'current_password_required', field: 'currentPassword' })
    await t.query(`UPDATE users SET password_hash = $2, password_set_at = now(), updated_at = now() WHERE id = $1`, [actor.userId, hash])
  })
  await revokeUserSessions(db, actor.userId, keepToken, resetting)
  const fresh = (await loadActor(db, actor.userId))!
  return { next: fresh.next, actor: fresh }
}

export async function refreshSession(db: Db, refreshToken: string): Promise<{ session: AuthSession }> {
  const rotated = await rotateSession(refreshToken)
  if (!rotated) throw fail.unauthorized('Please sign in again.', { reason: 'sign_in_required' })
  if (devToolsEnabled()) await consume(db, `dev-refresh:${rotated.userId}`, Number.MAX_SAFE_INTEGER, 86_400)
  return { session: rotated.session }
}

const DEVICE_TOKEN = /^[0-9a-f]{64,200}$/

export async function signOutSession(db: Db, token: string | null, deviceToken: string | null = null): Promise<void> {
  if (!token) return
  const device = deviceToken?.trim().toLowerCase() ?? null
  await revokeSession(db, token, device && DEVICE_TOKEN.test(device) ? device : null)
}

export async function devSession(db: Db, userId: string, kind: SessionKind, ttlSeconds?: number): Promise<AuthSession> {
  if (!devToolsEnabled()) throw new Error('devSession is for development only')
  return createSession(db, userId, kind, { ttlSeconds })
}

export async function devPrepare(db: Db, userId: string, password = DEV_PASSWORD): Promise<void> {
  if (!devToolsEnabled()) throw new Error('devPrepare is for development only')
  const user = await maybeOne<{ phone: string | null; verified: boolean; hasPassword: boolean }>(db,
    `SELECT phone, phone_verified_at IS NOT NULL AS verified, password_hash IS NOT NULL AS "hasPassword" FROM users WHERE id = $1`, [userId])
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
    `UPDATE users SET phone = COALESCE($2, phone), phone_verified_at = COALESCE(phone_verified_at, now()), password_set_at = COALESCE(password_set_at, now()),
       password_hash = COALESCE(password_hash, $3), updated_at = now() WHERE id = $1`,
    [userId, phone, user.hasPassword ? null : await hashPassword(password)])
  await db.query(
    `UPDATE players p SET tier = 'intermediate', updated_at = now() FROM users u
     WHERE p.user_id = u.id AND u.id = $1 AND u.onboarded_at IS NOT NULL AND u.plays_tennis IS DISTINCT FROM false
       AND p.utr_singles IS NULL AND p.utr_doubles IS NULL AND p.ntrp IS NULL AND p.wtn IS NULL AND p.tier IS NULL`, [userId])
}
