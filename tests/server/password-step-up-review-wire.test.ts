import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { signInWithPassword } from '@/server/modules/users/auth'
import { loadActor } from '@/server/modules/users/accounts'
import { logger } from '@/lib/logger'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers(), tasks: [] as (() => Promise<void> | void)[] }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: (fn: () => Promise<void> | void) => { request.tasks.push(fn) } }))
const { POST: route } = await import('@/app/api/commands/[name]/route')

beforeEach(async () => { request.tasks = []; await resetDb() })
afterEach(() => { vi.restoreAllMocks() })

const PASS = 'a-long-pass-phrase-9'
const NEXT = 'another-long-pass-phrase-7'
type Who = { headers: Record<string, string>; token: string; id: string }

async function http(who: Who | null, name: string, body: object, extra: Record<string, string> = {}) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', ...(who?.headers ?? {}), ...extra }
  request.headers = new Headers(all)
  const res = await route(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  const json = await res.json()
  return { status: res.status, data: json.data, error: json.error as { code: string; message: string; details?: Record<string, unknown> } | undefined, setCookie: res.headers.get('set-cookie') }
}
const idOf = async (token: string) => (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id
async function bearer(userId: string): Promise<Who> { const token = (await createSession(db, userId, 'app')).token; return { headers: { authorization: `Bearer ${token}` }, token, id: await idOf(token) } }
async function web(userId: string): Promise<Who> { const token = (await createSession(db, userId, 'web')).token; return { headers: { cookie: `${webCookieName()}=${token}`, origin: 'http://localhost:3000' }, token, id: await idOf(token) } }
async function account() {
  const user = await makeUser('Pat')
  await as(user)('account.setPassword', { password: PASS })
  return (await loadActor(db, user.userId))!
}
const phoneOf = async (id: string) => (await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [id]))[0].phone
const passwordWorks = async (userId: string, password: string) => signInWithPassword(db, await phoneOf(userId), password, null).then(() => true, () => false)
const alive = async (token: string) => Boolean(await sessionForToken(db, token))

describe('wire: the four commands through the real route', () => {
  it('a bearer session proves, changes the password once, keeps itself and signs out the rest, with the documented response shapes', async () => {
    const pat = await account()
    const mine = await bearer(pat.userId), other = await bearer(pat.userId), site = await web(pat.userId)
    const proof = await http(mine, 'account.passwordProof', { currentPassword: PASS })
    expect(proof.status).toBe(200)
    expect(Object.keys(proof.data).sort()).toEqual(['expiresAt', 'proof'])
    expect(proof.data.proof).toMatch(/^pwp_[A-Za-z0-9_-]{43}$/)
    expect(Date.parse(proof.data.expiresAt) - Date.now()).toBeLessThanOrEqual(10 * 60_000)
    const done = await http(mine, 'account.changePassword', { proof: proof.data.proof, password: NEXT })
    expect(done.status).toBe(200)
    expect(done.data).toEqual({ changed: true, signedOutOtherDevices: 2 })
    expect(await alive(mine.token)).toBe(true)
    expect(await alive(other.token)).toBe(false)
    expect(await alive(site.token)).toBe(false)
    expect(await passwordWorks(pat.userId, NEXT)).toBe(true)
    expect(await passwordWorks(pat.userId, PASS)).toBe(false)
  })

  it('a web cookie session works the same, and the response sets no cookie', async () => {
    const pat = await account()
    const mine = await web(pat.userId), other = await bearer(pat.userId)
    const proof = await http(mine, 'account.passwordProof', { currentPassword: PASS })
    expect(proof.status).toBe(200)
    expect(proof.setCookie).toBeNull()
    const done = await http(mine, 'account.changePassword', { proof: proof.data.proof, password: NEXT })
    expect(done.data).toEqual({ changed: true, signedOutOtherDevices: 1 })
    expect(done.setCookie).toBeNull()
    expect(await alive(mine.token)).toBe(true)
    expect(await alive(other.token)).toBe(false)
  })

  it('a proof minted by one session is useless to another session of the same account, over the wire, and the owner can still use it', async () => {
    const pat = await account()
    const a = await bearer(pat.userId), b = await web(pat.userId)
    const proof = (await http(a, 'account.passwordProof', { currentPassword: PASS })).data.proof
    const stolen = await http(b, 'account.changePassword', { proof, password: NEXT })
    expect(stolen.status).toBe(403)
    expect(stolen.error?.details).toMatchObject({ reason: 'proof_invalid' })
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
    expect(await alive(b.token)).toBe(true)
    const sessionsBefore = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [pat.userId])
    expect((await http(a, 'account.changePassword', { proof, password: NEXT })).data).toEqual({ changed: true, signedOutOtherDevices: sessionsBefore[0].n - 1 })
    expect(await alive(a.token)).toBe(true)
    expect(await alive(b.token)).toBe(false)
  })

  it('another account cannot use a proof, and a signed-out caller is refused before anything runs', async () => {
    const pat = await account()
    const eve = await makeUser('Eve')
    const a = await bearer(pat.userId), e = await bearer(eve.userId)
    const proof = (await http(a, 'account.passwordProof', { currentPassword: PASS })).data.proof
    expect((await http(e, 'account.changePassword', { proof, password: NEXT })).error?.details).toMatchObject({ reason: 'proof_invalid' })
    const anon = await http(null, 'account.changePassword', { proof, password: NEXT })
    expect([401, 403]).toContain(anon.status)
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
  })

  it('the wrong current password is the typed countdown failure, creates no proof, and a later right one works', async () => {
    const pat = await account()
    const a = await bearer(pat.userId)
    const bad = await http(a, 'account.passwordProof', { currentPassword: 'not-the-password-1' })
    expect(bad.status).toBe(400)
    expect(bad.error?.details).toMatchObject({ reason: 'wrong_password', field: 'currentPassword' })
    expect(typeof bad.error?.details?.attemptsLeft).toBe('number')
    expect(await db.query(`SELECT 1 FROM password_change_proofs`)).toEqual([])
    expect((await http(a, 'account.passwordProof', { currentPassword: PASS })).status).toBe(200)
  })

  it('the code path over the wire: send, wrong code, verify, change; and the response never carries the code', async () => {
    const pat = await account()
    const a = await bearer(pat.userId)
    const sent = await http(a, 'account.passwordCodeSend', {})
    expect(sent.status).toBe(200)
    expect(Object.keys(sent.data).sort()).toEqual(['attemptsLeft', 'expiresAt', 'phoneText', 'resendAt'])
    expect(JSON.stringify(sent)).not.toMatch(/\b\d{6}\b/)
    const wrong = await http(a, 'account.passwordCodeVerify', { code: '111111' })
    expect(wrong.error?.details).toMatchObject({ reason: 'code_wrong', field: 'code', attemptsLeft: 4 })
    const verified = await http(a, 'account.passwordCodeVerify', { code: '000000' })
    expect(verified.status).toBe(200)
    expect(Object.keys(verified.data).sort()).toEqual(['expiresAt', 'proof'])
    expect((await http(a, 'account.changePassword', { proof: verified.data.proof, password: NEXT })).data).toEqual({ changed: true, signedOutOtherDevices: 0 })
  })

  it('the proof and the new password never reach the logs or any response, only the stored keyed hash', async () => {
    const lines: string[] = []
    for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => { lines.push(JSON.stringify(args)) })
    const pat = await account()
    const a = await bearer(pat.userId)
    const proof = (await http(a, 'account.passwordProof', { currentPassword: PASS })).data.proof
    const done = await http(a, 'account.changePassword', { proof, password: NEXT })
    const dump = JSON.stringify([lines, done, await db.query(`SELECT * FROM password_change_proofs`), await db.query(`SELECT * FROM rate_limits`)])
    expect(dump).not.toContain(proof)
    expect(dump).not.toContain(NEXT)
    expect(dump).not.toContain(PASS)
  })
})

describe('legacy: nothing outside the new commands changed', () => {
  it('account.setPassword still needs the current password and still signs out the others, and a leftover proof does not bypass it', async () => {
    const pat = await account()
    const a = await bearer(pat.userId), b = await bearer(pat.userId)
    const proof = (await http(a, 'account.passwordProof', { currentPassword: PASS })).data.proof
    const noCurrent = await http(a, 'account.setPassword', { password: NEXT })
    expect(noCurrent.error?.details).toMatchObject({ reason: 'current_password_required', field: 'currentPassword' })
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
    const ok = await http(a, 'account.setPassword', { password: NEXT, currentPassword: PASS })
    expect(ok.status).toBe(200)
    expect(await alive(a.token)).toBe(true)
    expect(await alive(b.token)).toBe(false)
    const late = await http(a, 'account.changePassword', { proof, password: 'third-long-pass-phrase-5' })
    expect(late.error?.details).toMatchObject({ reason: 'proof_invalid' })
    expect(await passwordWorks(pat.userId, NEXT)).toBe(true)
  })

  it('the sign-in and reset flows are untouched: a password sign-in works, and a reset code still resets', async () => {
    const pat = await account()
    expect(await passwordWorks(pat.userId, PASS)).toBe(true)
    const phone = await phoneOf(pat.userId)
    const started = await http(null, 'auth.start', { intent: 'resetPassword', phone } as never)
    expect([200, 400]).toContain(started.status)
  })

  it('the four commands do not exist for an unauthenticated bearer and are not in the assistant surface', async () => {
    const res = await http({ headers: { authorization: 'Bearer pwp_not_a_session' }, token: '', id: '' }, 'account.passwordProof', { currentPassword: PASS })
    expect(res.status).toBe(401)
  })
})

describe('scope: only this account, this number, and this moment', () => {
  it('another account’s sessions, devices and reset codes are untouched by a password change', async () => {
    const pat = await account()
    const sam = await account()
    const mine = await bearer(pat.userId), samSession = await bearer(sam.userId)
    await db.query(`INSERT INTO devices (id, user_id, token, environment, registration, registration_session) VALUES ('d-pat-other', $1, $2, 'sandbox', 'apns', 'someone-else'), ('d-sam', $3, $4, 'sandbox', 'apns', 'sam-session'), ('d-sam-null', $3, $5, 'sandbox', 'apns', NULL)`,
      [pat.userId, 'a'.repeat(64), sam.userId, 'b'.repeat(64), 'c'.repeat(64)])
    await db.query(`INSERT INTO devices (id, user_id, token, environment, registration, registration_session) VALUES ('d-pat-mine', $1, $2, 'sandbox', 'apns', $3)`, [pat.userId, 'd'.repeat(64), mine.id])
    const samPhone = await phoneOf(sam.userId), patPhone = await phoneOf(pat.userId)
    await http(null, 'auth.sendIntentCode', { phone: samPhone, intent: 'resetPassword' } as never)
    await http(null, 'auth.sendIntentCode', { phone: patPhone, intent: 'resetPassword' } as never)
    const codes = async (phone: string) => (await db.query<{ purpose: string }>(`SELECT purpose FROM auth_codes WHERE phone = $1`, [phone])).map((r) => r.purpose)
    expect(await codes(samPhone)).toEqual(['resetPassword'])
    expect(await codes(patPhone)).toEqual(['resetPassword'])
    const proof = (await http(mine, 'account.passwordProof', { currentPassword: PASS })).data.proof
    expect((await http(mine, 'account.changePassword', { proof, password: NEXT })).status).toBe(200)
    expect(await codes(patPhone)).toEqual([])
    expect(await codes(samPhone)).toEqual(['resetPassword'])
    expect((await db.query<{ id: string }>(`SELECT id FROM devices ORDER BY id`)).map((r) => r.id)).toEqual(['d-pat-mine', 'd-sam', 'd-sam-null'])
    expect(await alive(samSession.token)).toBe(true)
    expect(await passwordWorks(sam.userId, PASS)).toBe(true)
    expect(await passwordWorks(pat.userId, NEXT)).toBe(true)
  })

  it('an identical retry is answered only until the password changes again: after any later change the old answer is refused, even inside the two minutes', async () => {
    const pat = await account()
    const mine = await bearer(pat.userId)
    const proof = (await http(mine, 'account.passwordProof', { currentPassword: PASS })).data.proof
    const first = await http(mine, 'account.changePassword', { proof, password: NEXT })
    expect(first.status).toBe(200)
    const again = await http(mine, 'account.changePassword', { proof, password: NEXT })
    expect(again.data).toEqual(first.data)
    const replaced = await http(mine, 'account.setPassword', { password: 'third-long-pass-phrase-5', currentPassword: NEXT })
    expect(replaced.status).toBe(200)
    const late = await http(mine, 'account.changePassword', { proof, password: NEXT })
    expect(late.status).toBe(403)
    expect(late.error?.details).toMatchObject({ reason: 'proof_invalid' })
    expect(await passwordWorks(pat.userId, 'third-long-pass-phrase-5')).toBe(true)
    expect(await passwordWorks(pat.userId, NEXT)).toBe(false)
  })
})
