import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'crypto'
import { db } from '@/server/db'
import { runCommand } from '@/server/commands/run'
import { createSession, sessionForToken } from '@/server/auth/sessions'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const real = Boolean(process.env.TEST_DATABASE_URL)
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const PASS = 'a-long-pass-phrase-9'
const NEXT = 'another-long-pass-phrase-7'
const LATER = 'a-third-long-pass-phrase-3'

interface Sess { token: string; id: string }
async function sessionFor(userId: string): Promise<Sess> {
  const s = await createSession(db, userId, 'app', {})
  const [row] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = $1`, [sha256(s.token)])
  return { token: s.token, id: row.id }
}
const call = (actor: Actor, sess: Sess, name: string, input: unknown) =>
  runCommand(name, input, { actor, ip: '127.0.0.1', requestId: 't', token: sess.token, authSessionKey: sess.id, client: 'app', authKind: 'app', authVia: 'bearer' }) as Promise<{ proof: string }>
const settle = (p: Promise<unknown>) => p.then((value) => ({ ok: true as const, value }), (error: { status?: number; details?: { reason?: string }; code?: string }) => ({ ok: false as const, error }))

async function account() {
  const user = await makeUser('Pat')
  await as(user)('account.setPassword', { password: PASS })
  return (await loadActor(db, user.userId))!
}

describe.skipIf(!real)('Change password on real PostgreSQL: simultaneous requests', () => {
  beforeEach(resetDb)

  it('two simultaneous changes with one proof and different passwords: exactly one wins, the other is proof_invalid, and the password is the winner’s', async () => {
    const pat = await account()
    const mine = await sessionFor(pat.userId)
    const [{ hash, phone }] = await db.query<{ hash: string; phone: string }>(`SELECT password_hash AS hash, phone FROM users WHERE id = $1`, [pat.userId])
    const { signInWithPassword } = await import('@/server/modules/users/auth')
    for (let round = 0; round < 15; round++) {
      await db.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [pat.userId, hash])
      await db.query(`DELETE FROM rate_limits`)
      const other = await sessionFor(pat.userId)
      const { proof } = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
      const results = await Promise.all([settle(call(pat, mine, 'account.changePassword', { proof, password: NEXT })), settle(call(pat, mine, 'account.changePassword', { proof, password: LATER }))])
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      const loser = results.find((r) => !r.ok) as { error: { details?: { reason?: string } } }
      expect(loser.error.details?.reason).toBe('proof_invalid')
      const winnerPassword = results[0].ok ? NEXT : LATER
      const loserPassword = results[0].ok ? LATER : NEXT
      await expect(signInWithPassword(db, phone, winnerPassword, null)).resolves.toBeTruthy()
      await expect(signInWithPassword(db, phone, loserPassword, null)).rejects.toBeTruthy()
      expect(await sessionForToken(db, other.token)).toBeNull()
      expect(await sessionForToken(db, mine.token)).toBeTruthy()
    }
  }, 180_000)

  it('two simultaneous identical requests both answer the same success, change the password once and revoke once', async () => {
    const pat = await account()
    const mine = await sessionFor(pat.userId)
    await sessionFor(pat.userId)
    const { proof } = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
    const results = await Promise.all([settle(call(pat, mine, 'account.changePassword', { proof, password: NEXT })), settle(call(pat, mine, 'account.changePassword', { proof, password: NEXT }))])
    expect(results.every((r) => r.ok)).toBe(true)
    expect(results.map((r) => (r as { value: unknown }).value)).toEqual([{ changed: true, signedOutOtherDevices: 1 }, { changed: true, signedOutOtherDevices: 1 }])
    expect(await db.query(`SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [pat.userId])).toEqual([{ n: 1 }])
  }, 120_000)

  it('simultaneous text-code verifies cannot both mint a proof from one code, and a verify racing a Change mobile verify never deadlocks', async () => {
    const pat = await account()
    const mine = await sessionFor(pat.userId)
    for (let round = 0; round < 10; round++) {
      await db.query(`DELETE FROM rate_limits`)
      await call(pat, mine, 'account.passwordCodeSend', {})
      const both = await Promise.all([settle(call(pat, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE })), settle(call(pat, mine, 'account.passwordCodeVerify', { code: DEV_PHONE_CODE }))])
      expect(both.filter((r) => r.ok)).toHaveLength(1)
      const bad = both.find((r) => !r.ok) as { error: { details?: { reason?: string } } }
      expect(bad.error.details?.reason).toBe('no_code')
    }
    const [{ hash, phone }] = await db.query<{ hash: string; phone: string }>(`SELECT password_hash AS hash, phone FROM users WHERE id = $1`, [pat.userId])
    for (let round = 0; round < 10; round++) {
      await db.query(`UPDATE users SET password_hash = $2, phone = $3 WHERE id = $1`, [pat.userId, hash, phone])
      await db.query(`DELETE FROM rate_limits`)
      const { proof } = await call(pat, mine, 'account.passwordProof', { currentPassword: PASS })
      await call(pat, mine, 'account.changePhoneStart', { phone: '(415) 555-0142', currentPassword: PASS })
      const raced = await Promise.all([
        settle(call(pat, mine, 'account.changePassword', { proof, password: NEXT })),
        settle(call(pat, mine, 'account.changePhoneVerify', { phone: '(415) 555-0142', code: DEV_PHONE_CODE })),
      ])
      for (const r of raced) if (!r.ok) expect(`${r.error.status}:${r.error.details?.reason}`).toMatch(/^(403:proof_invalid|403:reauth_required|409:phone_changed|400:no_code)$/)
      expect(raced.some((r) => r.ok)).toBe(true)
    }
  }, 180_000)
})
