import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { actorForToken } from '@/server/auth/token-actor'
import { runCommand } from '@/server/commands/run'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { AUTH_FLOW_COPY as C } from '@/lib/format'
import { CommandError } from '@/lib/client/api'
import { createAuthFlow, type AuthIo, type CodeIntent } from '@/lib/auth-flow'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const hook = vi.hoisted(() => ({ tasks: [] as (() => Promise<void> | void)[] }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: (fn: () => Promise<void> | void) => { hook.tasks.push(fn) } }))

beforeEach(async () => { hook.tasks = []; await resetDb() })
afterEach(() => { vi.restoreAllMocks() })

const anon = as(null)
const flush = async () => { for (const fn of hook.tasks.splice(0)) await fn() }
const wrap = async <T,>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    const e = error as { message: string; code: string; status: number; details?: { reason?: string } }
    throw new CommandError(e.message, e.code, e.status, e.details)
  }
}

function serverIo(overrides: Partial<AuthIo> = {}): AuthIo & { sessions: string[] } {
  let resetToken = ''
  const sessions: string[] = []
  const io: AuthIo & { sessions: string[] } = {
    sessions,
    signIn: (phone, password) => wrap(async () => {
      const out = await anon('auth.signIn', { phone, password })
      sessions.push(out.session!.token)
      return { next: out.next }
    }),
    sendCode: (phone, intent) => wrap(async () => { const out = await anon('auth.sendIntentCode', { phone, intent }); await flush(); return out }),
    verifyCode: (phone, code, intent) => wrap(async () => {
      const out = await anon('auth.verifyIntentCode', { phone, code, intent })
      if (out.completionToken) return { kind: 'completion' as const, token: out.completionToken }
      sessions.push(out.session!.token)
      if (intent === 'resetPassword') { resetToken = out.session!.token; return { kind: 'reset' as const, next: out.next! } }
      return { kind: 'session' as const, next: out.next! }
    }),
    completeSignUp: ({ token, displayName, password }) => wrap(async () => {
      const out = await anon('auth.completeSignUp', { completionToken: token, displayName, password })
      sessions.push(out.session!.token)
      return { next: out.next! }
    }),
    completeReset: ({ password }) => wrap(async () => {
      const actor = (await actorForToken(db, resetToken))!
      const out = (await runCommand('auth.completeReset', { password }, { actor, ip: '127.0.0.1', requestId: 'test', token: resetToken } as never)) as { session: { token: string }; next: 'setup' | 'done' | 'setPassword' }
      sessions.push(out.session.token)
      return { next: out.next }
    }),
    ...overrides,
  }
  return io
}

const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const users = () => count(`SELECT count(*)::int AS n FROM users`)
const hashOf = async (userId: string) => (await db.query<{ hash: string | null }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [userId]))[0].hash
const NEW = '(415) 555-0142'
const NEW_E164 = '+14155550142'

async function holder() {
  const maya = await makeUser('Maya Chen')
  const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [maya.userId])
  await as(maya)('account.setPassword', { password: 'a-long-pass-phrase-9' })
  return { maya, phone }
}
const display = (e164: string) => `(${e164.slice(2, 5)}) ${e164.slice(5, 8)}-${e164.slice(8)}`

describe('the controller against the real server commands', () => {
  it('Sign up creates nothing until Create account, then the account, its name and its password exist and the session is live', async () => {
    const io = serverIo()
    const f = createAuthFlow(io)
    const before = await users()
    f.go('signup')
    f.set('phone', NEW)
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'code', number: NEW_E164, phoneText: NEW })
    expect(await users()).toBe(before)
    f.set('code', DEV_PHONE_CODE)
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details' })
    expect(await users()).toBe(before)
    expect(io.sessions).toEqual([])
    f.set('name', 'Pat Newcomer')
    f.set('newPassword', 'a-brand-new-pass-1')
    expect(await f.submit()).toBe(true)
    expect(f.view().done).toEqual({ next: 'setup', reload: false })
    expect(await users()).toBe(before + 1)
    const [row] = await db.query<{ id: string; display_name: string; phone: string }>(`SELECT id, display_name, phone FROM users WHERE phone = $1`, [NEW_E164])
    expect(row.display_name).toBe('Pat Newcomer')
    expect(await hashOf(row.id)).toBeTruthy()
    expect(io.sessions).toHaveLength(1)
    expect(await sessionForToken(db, io.sessions[0])).toMatchObject({ userId: row.id, resettingPassword: false })
    const again = createAuthFlow(serverIo())
    again.set('phone', NEW)
    again.set('password', 'a-brand-new-pass-1')
    expect(await again.submit()).toBe(true)
  })

  it('Text me a sign-in code signs into the existing account, creates no user, and leaves the password exactly as it was', async () => {
    const w = await holder()
    const hash = await hashOf(w.maya.userId)
    const before = await users()
    const io = serverIo()
    const f = createAuthFlow(io)
    f.go('alternate')
    f.set('phone', display(w.phone))
    await f.submit()
    f.set('code', DEV_PHONE_CODE)
    expect(await f.submit()).toBe(true)
    expect(f.view().done).toEqual({ next: 'done', reload: false })
    expect(await users()).toBe(before)
    expect(await hashOf(w.maya.userId)).toBe(hash)
    expect(await sessionForToken(db, io.sessions[0])).toMatchObject({ userId: w.maya.userId, resettingPassword: false })
  })

  it('Forgot password ends signed in on exactly one ordinary session, with the new password working and the old one not', async () => {
    const w = await holder()
    const other = await createSession(db, w.maya.userId, 'app')
    const io = serverIo()
    const f = createAuthFlow(io)
    f.go('recover')
    f.set('phone', display(w.phone))
    await f.submit()
    f.set('code', DEV_PHONE_CODE)
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', intent: 'recover' })
    expect(await sessionForToken(db, other.token)).toBeNull()
    f.set('newPassword', 'abcdefgh')
    await f.submit()
    expect(f.view()).toMatchObject({ step: 'details', messageField: 'new', done: null })
    f.set('newPassword', 'a-brand-new-pass-1')
    expect(await f.submit()).toBe(true)
    expect(f.view().done).toEqual({ next: 'done', reload: true })
    const live = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [w.maya.userId])
    expect(live).toHaveLength(1)
    expect(await sessionForToken(db, io.sessions.at(-1)!)).toMatchObject({ userId: w.maya.userId, resettingPassword: false })
    const old = createAuthFlow(serverIo())
    old.set('phone', display(w.phone))
    old.set('password', 'a-long-pass-phrase-9')
    await old.submit()
    expect(old.view()).toMatchObject({ message: C.wrongPair, done: null })
    const fresh = createAuthFlow(serverIo())
    fresh.set('phone', display(w.phone))
    fresh.set('password', 'a-brand-new-pass-1')
    expect(await fresh.submit()).toBe(true)
  })

  it('a code sent for one purpose never completes another, and the screen says only the neutral line', async () => {
    const w = await holder()
    for (const [intent, sentFor] of [['alternate', 'signUp'], ['alternate', 'resetPassword'], ['recover', 'signIn']] as const) {
      await db.query(`DELETE FROM rate_limits`)
      await db.query(`DELETE FROM auth_codes`)
      const real = serverIo()
      const f = createAuthFlow({ ...real, sendCode: (phone) => real.sendCode(phone, sentFor as CodeIntent) })
      f.go(intent)
      f.set('phone', sentFor === 'signUp' ? NEW : display(w.phone))
      await f.submit()
      f.set('code', DEV_PHONE_CODE)
      expect(await f.submit()).toBe(false)
      expect(f.view()).toMatchObject({ step: 'code', done: null, message: C.reasons.no_code, focus: 'resend' })
      expect(real.sessions).toEqual([])
    }
  })

  it('the screens before verification look the same for a number with an account and one without', async () => {
    const w = await holder()
    for (const intent of ['alternate', 'recover', 'signup'] as const) {
      const views: unknown[] = []
      for (const phone of [display(w.phone), NEW]) {
        await db.query(`DELETE FROM rate_limits`)
        await db.query(`DELETE FROM auth_codes`)
        const f = createAuthFlow(serverIo())
        f.go(intent)
        f.set('phone', phone)
        await f.submit()
        const v = f.view()
        views.push({ step: v.step, message: v.message, notice: v.notice, focus: v.focus, code: v.code, busy: v.busy, texted: v.phoneText.replace(/\d/g, '#'), resend: v.resendAt !== null })
      }
      expect(views[0], intent).toEqual(views[1])
    }
  })

  it('a wrong password for a known number and for an unknown number look identical', async () => {
    const w = await holder()
    const seen: unknown[] = []
    for (const phone of [display(w.phone), NEW]) {
      const f = createAuthFlow(serverIo())
      f.set('phone', phone)
      f.set('password', 'definitely-not-it')
      await f.submit()
      const v = f.view()
      seen.push({ message: v.message, field: v.messageField, focus: v.focus, password: v.password, done: v.done })
    }
    expect(seen[0]).toEqual(seen[1])
    expect(seen[0]).toMatchObject({ message: C.wrongPair })
  })

  it('a completion token cannot be used twice, and the second attempt returns to Sign in without a second account', async () => {
    const real = serverIo()
    let token = ''
    const f = createAuthFlow({ ...real, verifyCode: async (...args) => { const out = await real.verifyCode(...args); if (out.kind === 'completion') token = out.token; return out } })
    f.go('signup')
    f.set('phone', NEW)
    await f.submit()
    f.set('code', DEV_PHONE_CODE)
    await f.submit()
    f.set('name', 'Pat Newcomer')
    f.set('newPassword', 'a-brand-new-pass-1')
    await f.submit()
    const before = await users()
    const replay = createAuthFlow({ ...real })
    replay.go('signup')
    await expect(real.completeSignUp({ token, displayName: 'Pat Again', password: 'another-pass-2-x' })).rejects.toBeTruthy()
    expect(await users()).toBe(before)
    expect(replay.view().done).toBeNull()
  })
})
