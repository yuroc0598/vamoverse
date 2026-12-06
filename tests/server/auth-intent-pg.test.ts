import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { loadActor } from '@/server/modules/users/accounts'
import { actorForToken } from '@/server/auth/token-actor'
import { runCommand } from '@/server/commands/run'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const real = Boolean(process.env.TEST_DATABASE_URL)
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const anon = as(null)
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(sql, params))[0].n
const reason = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? (r.reason as { details?: { reason?: string } }).details?.reason : null)

beforeEach(async () => { if (real) await resetDb() })

describe.skipIf(!real)('sign-in intents on a real PostgreSQL server', () => {
  it('runs on PostgreSQL 16 with the migrations applied', async () => {
    const [{ version }] = await db.query<{ version: string }>(`SELECT version()`)
    expect(version).toMatch(/^PostgreSQL 16/)
  })

  it('two correct sign-in submits at once make one session', async () => {
    for (let i = 0; i < 10; i++) {
      await resetDb()
      const holder = await makeUser('Pat Password')
      const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
      await anon('auth.sendIntentCode', { phone, intent: 'signIn' })
      const settled = await Promise.allSettled([1, 2].map(() => anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'signIn' })))
      expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1)
      expect(settled.map(reason).filter(Boolean)).toEqual(['no_code'])
      expect(await count(`SELECT count(*)::int AS n FROM auth_sessions`)).toBe(1)
    }
  }, 120_000)

  it('two completions at once create exactly one account and one session; every later replay is neutral', async () => {
    for (let i = 0; i < 12; i++) {
      await resetDb()
      const phone = `(415) 555-03${String(i).padStart(2, '0')}`
      await anon('auth.sendIntentCode', { phone, intent: 'signUp' })
      const verified = await anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'signUp' })
      const input = { completionToken: verified.completionToken!, displayName: 'Nia Newcomer', password: 'a-long-pass-phrase-9' }
      const settled = await Promise.allSettled([anon('auth.completeSignUp', input), anon('auth.completeSignUp', input)])
      expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1)
      expect(settled.map(reason).filter(Boolean)).toEqual(['sign_up_unavailable'])
      expect(await count(`SELECT count(*)::int AS n FROM users`)).toBe(1)
      expect(await count(`SELECT count(*)::int AS n FROM players`)).toBe(1)
      expect(await count(`SELECT count(*)::int AS n FROM auth_sessions`)).toBe(1)
      await expect(anon('auth.completeSignUp', input)).rejects.toMatchObject({ details: { reason: 'sign_up_unavailable' } })
    }
  }, 180_000)

  it('a request replacing the challenge while a verify runs never turns the verify into another purpose', async () => {
    const outcomes = { verified: 0, neutral: 0 }
    for (let i = 0; i < 20; i++) {
      await resetDb()
      const holder = await makeUser('Pat Password')
      const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
      const other = await createSession(db, holder.userId, 'app')
      await anon('auth.sendIntentCode', { phone, intent: 'signIn' })
      await db.query(`DELETE FROM rate_limits WHERE key LIKE 'intent-resend:%'`)
      const [verify, send] = await Promise.allSettled([
        anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'signIn' }),
        anon('auth.sendIntentCode', { phone, intent: 'resetPassword' }),
      ])
      expect(send.status).toBe('fulfilled')
      if (verify.status === 'fulfilled') {
        outcomes.verified++
        const session = await sessionForToken(db, (verify.value as { session: { token: string } }).session.token)
        expect(session!.resettingPassword).toBe(false)
      } else {
        outcomes.neutral++
        expect(['no_code', 'code_wrong']).toContain(reason(verify))
      }
      expect(await sessionForToken(db, other.token)).toBeTruthy()
      expect(await count(`SELECT count(*)::int AS n FROM auth_sessions WHERE revoked_at IS NULL AND password_reset_until IS NOT NULL`)).toBe(0)
    }
    expect(outcomes.verified + outcomes.neutral).toBe(20)
  }, 180_000)

  it('completeReset racing a fresh sign-in ends the reset session, keeps the new password and returns an ordinary session', async () => {
    for (let i = 0; i < 12; i++) {
      await resetDb()
      const holder = await makeUser('Pat Password')
      const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
      await as(holder)('account.setPassword', { password: 'a-long-pass-phrase-9' })
      await anon('auth.sendIntentCode', { phone, intent: 'resetPassword' })
      const verified = await anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' })
      const actor = (await actorForToken(db, verified.session!.token))!
      const finish = runCommand('auth.completeReset', { password: 'a-brand-new-pass-1' }, { actor, ip: '127.0.0.1', requestId: 'test', token: verified.session!.token } as never)
      const signIn = anon('auth.signIn', { phone, password: 'a-long-pass-phrase-9' })
      const [done] = await Promise.allSettled([finish, signIn])
      expect(done.status).toBe('fulfilled')
      const session = (done as PromiseFulfilledResult<{ session: { token: string } }>).value.session
      expect(await sessionForToken(db, verified.session!.token)).toBeNull()
      expect((await sessionForToken(db, session.token))!.resettingPassword).toBe(false)
      expect((await loadActor(db, holder.userId))!.hasPassword).toBe(true)
      await expect(anon('auth.signIn', { phone, password: 'a-long-pass-phrase-9' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
      expect((await anon('auth.signIn', { phone, password: 'a-brand-new-pass-1' })).next).toBe('done')
    }
  }, 180_000)
})
