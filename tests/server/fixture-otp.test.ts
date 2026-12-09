import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { runCommand } from '@/server/commands/run'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const hook = vi.hoisted(() => ({ tasks: [] as (() => Promise<void> | void)[] }))
vi.mock('next/server', async (load) => ({
  ...(await load<typeof import('next/server')>()),
  after: (fn: () => Promise<void> | void) => { hook.tasks.push(fn) },
}))
const flush = async () => { for (const fn of hook.tasks.splice(0)) await fn() }

beforeEach(async () => { hook.tasks = []; await resetDb() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

const NEW = '(415) 555-0142'
const NEW2 = '(415) 555-0143'

function stubFixture(code: string | null, ttlSeconds?: string) {
  const port = new URL(process.env.DATABASE_URL!).port
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', `127.0.0.1:${port}`)
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  if (code !== null) vi.stubEnv('VAMO_FIXTURE_OTP_CODE', code)
  if (ttlSeconds !== undefined) vi.stubEnv('VAMO_FIXTURE_OTP_TTL_SECONDS', ttlSeconds)
}

const err = (run: () => Promise<unknown>) => run().then(
  () => ({ ok: true as const }),
  (e: { message: string; details?: { reason?: string } }) => ({ ok: false as const, message: e.message, reason: e.details?.reason }))

async function holder() {
  const user = await makeUser('Otp Holder')
  const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [user.userId])
  return { user, phone }
}

describe('fixture OTP switch (#66)', () => {
  it('default-off: the fixture value is just a wrong code on an ineligible number', async () => {
    const { phone } = await holder()
    await as(null)('auth.sendIntentCode', { phone, intent: 'signUp'} as never)
    const out = await err(() => as(null)('auth.verifyIntentCode', { phone, code: '000000', intent: 'signUp' } as never))
    expect(out).toMatchObject({ ok: false, reason: 'code_wrong' })
  })

  it('accepted-when-on across intents, incl. ineligible and existing numbers', async () => {
    stubFixture('000000')
    const { phone } = await holder()
    const signup = await as(null)('auth.verifyIntentCode', { phone: NEW, code: '000000', intent: 'signUp' } as never) as unknown as { completionToken: string }
    expect(typeof signup.completionToken).toBe('string')
    const existingSignup = await as(null)('auth.verifyIntentCode', { phone, code: '000000', intent: 'signUp' } as never) as unknown as { completionToken: string }
    expect(typeof existingSignup.completionToken).toBe('string')
    const reset = await as(null)('auth.verifyIntentCode', { phone, code: '000000', intent: 'resetPassword' } as never) as unknown as { session: { token: string } }
    expect(typeof reset.session.token).toBe('string')
    const signin = await as(null)('auth.verifyIntentCode', { phone, code: '000000', intent: 'signIn' } as never) as unknown as { session: { token: string } }
    expect(typeof signin.session.token).toBe('string')
    const legacy = await as(null)('auth.verifyCode', { phone, code: '000000' } as never) as unknown as { session: { token: string } }
    expect(typeof legacy.session.token).toBe('string')
    await as(null)('auth.sendIntentCode', { phone, intent: 'signIn' } as never)
    const wrong = await err(() => as(null)('auth.verifyIntentCode', { phone, code: '111111', intent: 'signIn' } as never))
    expect(wrong).toMatchObject({ ok: false, reason: 'code_wrong' })
  })

  it('short TTL expires the code (frame 68)', async () => {
    stubFixture(null, '1')
    const { phone } = await holder()
    const sent = await as(null)('auth.sendIntentCode', { phone, intent: 'signIn'} as never) as unknown as { expiresAt: Date }
    expect(new Date(sent.expiresAt).getTime() - Date.now()).toBeLessThan(5000)
    await new Promise((r) => setTimeout(r, 1200))
    const out = await err(() => as(null)('auth.verifyIntentCode', { phone, code: '000000', intent: 'signIn' } as never))
    expect(out).toMatchObject({ ok: false, reason: 'code_expired' })
  })

  it('guard: set code with a broken fixture env verifies nothing', async () => {
    vi.stubEnv('VAMO_FIXTURE_OTP_CODE', '000000')
    const { phone } = await holder()
    const out = await err(() => as(null)('auth.verifyIntentCode', { phone, code: '000000', intent: 'signIn' } as never))
    expect(out.ok).toBe(false)
    expect(String((out as { message: string }).message)).toMatch(/isolated self-play/)
  })

  it('change-mobile accepts the fixture code', async () => {
    stubFixture('000000')
    const user = await makeUser('Otp Mover', { onboard: true })
    await db.query(`UPDATE users SET password_hash = NULL WHERE id = $1`, [user.userId])
    const s = await createSession(db, user.userId, 'app', { primaryProof: true })
    const [sessRow] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = $1`, [createHash('sha256').update(s.token).digest('hex')])
    const run = (name: 'account.changePhoneStart' | 'account.changePhoneVerify', input: object) =>
      runCommand(name, input as never, { actor: user, ip: '127.0.0.1', requestId: 't', token: s.token, authSessionKey: sessRow.id }) as Promise<{ phone: string }>
    await run('account.changePhoneStart', { phone: NEW2 })
    await flush()
    await db.query(`UPDATE phone_change_challenges SET deliverable = false, code_hash = 'deadbeef' WHERE user_id = $1`, [user.userId])
    const done = await run('account.changePhoneVerify', { phone: NEW2, code: '000000' })
    expect(done.phone).toBe('+14155550143')
  })
})
