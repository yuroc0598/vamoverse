import { beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'crypto'
import { db } from '@/server/db'
import { createSession, pruneSessions, rotateSession, sessionForToken } from '@/server/auth/sessions'
import { loadActor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE, setPassword } from '@/server/modules/users/auth'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const anon = as(null)
const alive = async (token: string) => Boolean(await sessionForToken(db, token))
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

async function withPassword(name = 'Maya') {
  const user = await makeUser(name)
  await setPassword(db, user, 'longenough')
  return (await loadActor(db, user.userId))!
}

describe('passwords', () => {
  it('are stored as salted scrypt hashes, never as text', async () => {
    const maya = await withPassword('Maya')
    const sam = await withPassword('Sam')
    const rows = await db.query<{ hash: string }>(`SELECT password_hash AS hash FROM users WHERE id = ANY($1) ORDER BY id`, [[maya.userId, sam.userId]])
    for (const { hash } of rows) {
      expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/)
      expect(hash).not.toContain('longenough')
    }
    expect(rows[0].hash).not.toBe(rows[1].hash)
  })

  it('a wrong password and an unknown number get the same answer, and both do the slow hash', async () => {
    const maya = await withPassword()
    const timed = async (phone: string) => {
      const started = performance.now()
      const error = await anon('auth.signIn', { phone, password: 'wrongwrong' }).catch((e) => e)
      return { error: { status: error.status, message: error.message, details: error.details }, ms: performance.now() - started }
    }
    await timed('+14155550999')
    const wrong = await timed(maya.phone!)
    const unknown = await timed('+14155550998')
    expect(unknown.error).toEqual(wrong.error)
    expect(wrong.error.details).toEqual({ reason: 'wrong_password' })
    expect(unknown.ms).toBeGreaterThan(wrong.ms * 0.3)
  })
})

describe('app sessions', () => {
  it('stores only hashes of the tokens', async () => {
    const maya = await withPassword()
    const { session } = await anon('auth.signIn', { phone: maya.phone!, password: 'longenough' })
    const [row] = await db.query<Record<string, unknown>>(`SELECT * FROM auth_sessions`)
    const [id, refreshSecret] = session.refreshToken.split('.')
    expect(row).toMatchObject({ id, kind: 'app', access_hash: sha256(session.token), refresh_hash: sha256(refreshSecret) })
    expect(JSON.stringify(row)).not.toContain(session.token)
    expect(JSON.stringify(row)).not.toContain(refreshSecret)
    expect(new Date(session.expiresAt).getTime() - Date.now()).toBeGreaterThan(59 * 60_000)
    expect(new Date(session.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000)
  })

  it('each refresh gives a new pair; the old access token stops working', async () => {
    const maya = await makeUser('Maya')
    const first = await createSession(db, maya.userId, 'app')
    const second = (await rotateSession(first.refreshToken))!
    expect(second.userId).toBe(maya.userId)
    expect(second.session.token).not.toBe(first.token)
    expect(second.session.refreshToken).not.toBe(first.refreshToken)
    expect(second.session.refreshToken.split('.')[0]).toBe(first.refreshToken.split('.')[0])
    expect(await alive(first.token)).toBe(false)
    expect(await alive(second.session.token)).toBe(true)
    const [row] = await db.query<{ days: number }>(`SELECT round(extract(epoch FROM refresh_expires_at - now()) / 86400)::int AS days FROM auth_sessions`)
    expect(row.days).toBe(90)
  })

  it('an old refresh token used again signs that device out', async () => {
    const maya = await makeUser('Maya')
    const other = await createSession(db, maya.userId, 'app')
    const first = await createSession(db, maya.userId, 'app')
    const second = (await rotateSession(first.refreshToken))!
    await db.query(`UPDATE auth_sessions SET rotated_at = now() - interval '11 seconds'`)
    expect(await rotateSession(first.refreshToken)).toBeNull()
    expect(await alive(second.session.token)).toBe(false)
    expect(await rotateSession(second.session.refreshToken)).toBeNull()
    expect(await alive(other.token)).toBe(true)
    await expect(anon('auth.refresh', { refreshToken: second.session.refreshToken })).rejects.toMatchObject({ status: 401, details: { reason: 'sign_in_required' } })
  })

  it('two refreshes with the same token within 10 seconds both work', async () => {
    const maya = await makeUser('Maya')
    const first = await createSession(db, maya.userId, 'app')
    const a = (await rotateSession(first.refreshToken))!
    const b = (await rotateSession(first.refreshToken))!
    expect(b.session.token).not.toBe(a.session.token)
    expect(await alive(b.session.token)).toBe(true)
    expect(await rotateSession(b.session.refreshToken)).not.toBeNull()
  })

  it('an expired refresh token or a made-up one is refused without touching other sessions', async () => {
    const maya = await makeUser('Maya')
    const s = await createSession(db, maya.userId, 'app')
    expect(await rotateSession(`${s.refreshToken.split('.')[0]}.made-up`)).toBeNull()
    expect(await alive(s.token)).toBe(false)
    const t = await createSession(db, maya.userId, 'app')
    await db.query(`UPDATE auth_sessions SET refresh_expires_at = now() - interval '1 second' WHERE revoked_at IS NULL`)
    expect(await rotateSession(t.refreshToken)).toBeNull()
    expect(await rotateSession('no-dot-here')).toBeNull()
  })
})

describe('signing out and revoking', () => {
  it('signing out on one device leaves the others signed in', async () => {
    const maya = await makeUser('Maya')
    const phone = await createSession(db, maya.userId, 'app')
    const laptop = await createSession(db, maya.userId, 'web')
    const tablet = await createSession(db, maya.userId, 'app')
    await as(maya)('auth.signOut', { token: phone.token })
    expect(await alive(phone.token)).toBe(false)
    expect(await rotateSession(phone.refreshToken)).toBeNull()
    expect(await alive(laptop.token)).toBe(true)
    expect(await alive(tablet.token)).toBe(true)
  })

  it('a password reset by code signs out every other device', async () => {
    const maya = await withPassword()
    const phone = await createSession(db, maya.userId, 'app')
    const laptop = await createSession(db, maya.userId, 'web')
    await anon('auth.sendCode', { phone: maya.phone!, purpose: 'resetPassword' })
    const reset = await anon('auth.verifyCode', { phone: maya.phone!, code: DEV_PHONE_CODE })
    expect(reset.next).toBe('setPassword')
    expect(await alive(phone.token)).toBe(false)
    expect(await alive(laptop.token)).toBe(false)
    expect(await alive(reset.session.token)).toBe(true)
  })

  it('changing the password keeps this device and signs out the rest', async () => {
    const maya = await withPassword()
    const here = await createSession(db, maya.userId, 'app')
    const there = await createSession(db, maya.userId, 'app')
    await setPassword(db, maya, 'brandnew1', here.token)
    expect(await alive(here.token)).toBe(true)
    expect(await alive(there.token)).toBe(false)
  })

  it('deleting the account signs out everywhere', async () => {
    const maya = await withPassword()
    const phone = await createSession(db, maya.userId, 'app')
    const laptop = await createSession(db, maya.userId, 'web')
    await as(maya)('account.delete', { confirm: 'DELETE' })
    expect(await alive(phone.token)).toBe(false)
    expect(await alive(laptop.token)).toBe(false)
    expect(await rotateSession(phone.refreshToken)).toBeNull()
    expect((await db.query<{ hash: string | null }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [maya.userId]))[0].hash).toBeNull()
  })

  it('the hourly job clears out ended sessions and old codes', async () => {
    const maya = await makeUser('Maya')
    const kept = await createSession(db, maya.userId, 'app')
    await createSession(db, maya.userId, 'app')
    await createSession(db, maya.userId, 'web')
    await db.query(`UPDATE auth_sessions SET revoked_at = now() - interval '2 days' WHERE kind = 'web'`)
    await db.query(`UPDATE auth_sessions SET refresh_expires_at = now() - interval '1 second' WHERE kind = 'app' AND access_hash <> $1`, [sha256(kept.token)])
    await anon('auth.start', { phone: '+14155550123' })
    await db.query(`UPDATE auth_codes SET expires_at = now() - interval '2 days'`)
    expect(await pruneSessions(db)).toBe(2)
    expect(await alive(kept.token)).toBe(true)
    expect(await db.query(`SELECT 1 FROM auth_codes`)).toEqual([])
  })
})

describe('code limits', () => {
  it('five codes per number per hour', async () => {
    for (let i = 0; i < 5; i++) {
      await anon('auth.start', { phone: '+14155550124' })
      await db.query(`UPDATE auth_codes SET resend_at = now()`)
    }
    await expect(anon('auth.start', { phone: '+14155550124' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })
})
