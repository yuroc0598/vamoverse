import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { sessionForToken } from '@/server/auth/sessions'
import { actorForToken } from '@/server/auth/token-actor'
import { runCommand } from '@/server/commands/run'
import { loadActor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const real = Boolean(process.env.TEST_DATABASE_URL)
const anon = as(null)

beforeEach(async () => { await resetDb() })

async function resetSession() {
  const holder = await makeUser('Pat Password')
  const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
  await as(holder)('account.setPassword', { password: 'a-long-pass-phrase-9' })
  await anon('auth.sendIntentCode', { phone, intent: 'resetPassword' })
  const verified = await anon('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' })
  const actor = (await actorForToken(db, verified.session!.token))!
  const complete = (password: string) => runCommand('auth.completeReset', { password }, { actor, ip: '127.0.0.1', requestId: 'test', token: verified.session!.token } as never) as Promise<{ session: { token: string }; next: string }>
  return { holder, phone, token: verified.session!.token, complete }
}

const live = (userId: string) => db.query<{ id: string; resetting: boolean }>(`SELECT id, password_reset_until IS NOT NULL AS resetting FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [userId])

describe('two reset completions for one reset session', () => {
  it('a second completion after the first is refused and changes nothing', async () => {
    const w = await resetSession()
    const first = await w.complete('first-new-password-1')
    const before = await live(w.holder.userId)
    await expect(w.complete('second-new-password-2')).rejects.toBeTruthy()
    expect(await live(w.holder.userId)).toEqual(before)
    expect(before).toHaveLength(1)
    expect(before[0].resetting).toBe(false)
    expect((await sessionForToken(db, first.session.token))!.resettingPassword).toBe(false)
    expect((await anon('auth.signIn', { phone: w.phone, password: 'first-new-password-1' })).next).toBe('done')
    await expect(anon('auth.signIn', { phone: w.phone, password: 'second-new-password-2' })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
  })

  it.skipIf(!real)('simultaneous completions on a real PostgreSQL server: exactly one succeeds, exactly one ordinary live session remains, and the password is the winner’s', async () => {
    for (let i = 0; i < 15; i++) {
      await resetDb()
      const w = await resetSession()
      const settled = await Promise.allSettled([w.complete('winner-one-password-1'), w.complete('winner-two-password-2')])
      const won = settled.filter((s): s is PromiseFulfilledResult<{ session: { token: string }; next: string }> => s.status === 'fulfilled')
      expect(won).toHaveLength(1)
      expect(settled.filter((s) => s.status === 'rejected')).toHaveLength(1)
      const refused = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected')!.reason as { status?: number }
      expect([400, 401, 403, 409]).toContain(refused.status)
      const sessions = await live(w.holder.userId)
      expect(sessions).toHaveLength(1)
      expect(sessions[0].resetting).toBe(false)
      expect(await sessionForToken(db, w.token)).toBeNull()
      expect((await sessionForToken(db, won[0].value.session.token))!.resettingPassword).toBe(false)
      const winning = settled[0].status === 'fulfilled' ? 'winner-one-password-1' : 'winner-two-password-2'
      const losing = winning === 'winner-one-password-1' ? 'winner-two-password-2' : 'winner-one-password-1'
      expect((await loadActor(db, w.holder.userId))!.hasPassword).toBe(true)
      await expect(anon('auth.signIn', { phone: w.phone, password: losing })).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
      expect((await anon('auth.signIn', { phone: w.phone, password: winning })).next).toBe('done')
    }
  }, 180_000)
})
