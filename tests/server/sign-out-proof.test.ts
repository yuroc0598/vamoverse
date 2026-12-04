import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

const hooks = vi.hoisted(() => ({ wrap: null as null | ((t: Db) => Db) }))
vi.mock('@/server/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/server/db')>()
  return { ...original, tx: <T,>(fn: (t: Db) => Promise<T>): Promise<T> => original.tx((t) => fn(hooks.wrap ? hooks.wrap(t) : t)) }
})

const { db } = await import('@/server/db')
const { createSession } = await import('@/server/auth/sessions')
const { authForToken } = await import('@/server/auth/token-actor')
const { runCommand } = await import('@/server/commands/run')
const { pruneSessions } = await import('@/server/auth/sessions')

beforeEach(async () => {
  hooks.wrap = null
  await resetDb()
})

type Reply = { ok?: boolean; registered?: boolean; signOutProof: { proof: string; expiresAt: string } }
const T1 = 'a'.repeat(64)
const T2 = 'b'.repeat(64)

async function appSession(userId: string, kind: 'app' | 'web' = 'app') {
  const session = await createSession(db, userId, kind)
  const auth = (await authForToken(db, session.token))!
  const run = (name: string, input: unknown) => runCommand(name, input, { actor: auth.actor, ip: null, requestId: 'test', token: session.token, client: 'app', authKind: auth.kind, authSessionKey: auth.authSessionKey }) as Promise<Reply>
  return { session, sessionId: auth.authSessionKey, run }
}
const anon = (name: string, input: unknown) => runCommand(name, input, { actor: null, ip: null, requestId: 'test', token: null }) as Promise<Reply>
const register = async (s: Awaited<ReturnType<typeof appSession>>, token = T1) => (await s.run('devices.register', { token, environment: 'sandbox' })).signOutProof
const alive = async (token: string) => Boolean(await authForToken(db, token))
const devices = () => db.query<{ token: string; user_id: string; registration: string | null }>(`SELECT token, user_id, registration FROM devices ORDER BY token`)
const refused = { code: 'bad_request', details: { reason: 'invalid_sign_out_proof' } }

describe('minting', () => {
  it('devices.register returns a proof bound to the new registration; only a hash is stored', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const minted = await register(s)
    expect(minted.proof).toMatch(/^sop_[0-9a-f]{32}-[0-9a-f]{64}$/)
    expect(new Date(minted.expiresAt).getTime()).toBeGreaterThan(Date.now())
    const [row] = await db.query<Record<string, unknown>>(`SELECT * FROM sign_out_proofs`)
    expect(JSON.stringify(row)).not.toContain(minted.proof.split('-')[1])
    expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row.session_id).toBe(s.sessionId)
    expect((await devices())[0].registration).toBe(row.device_registration)
    expect(row.device_registration).toBeTruthy()
  })

  it('auth.signOutProof mints a session-only proof, or one bound to this user’s registration of a device token', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const plain = (await s.run('auth.signOutProof', {})).signOutProof
    expect(plain.proof).toMatch(/^sop_/)
    expect((await db.query<{ r: string | null }>(`SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1`, [plain.proof.split('-')[0]]))[0].r).toBeNull()
    await register(s)
    const bound = (await s.run('auth.signOutProof', { deviceToken: T1 })).signOutProof
    expect((await db.query<{ r: string | null }>(`SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1`, [bound.proof.split('-')[0]]))[0].r).toBe((await devices())[0].registration)
    const other = (await s.run('auth.signOutProof', { deviceToken: T2 })).signOutProof
    expect((await db.query<{ r: string | null }>(`SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1`, [other.proof.split('-')[0]]))[0].r).toBeNull()
  })

  it('a web session gets no proof, and a revoked session cannot mint one', async () => {
    const maya = await makeUser('Maya')
    const web = await appSession(maya.userId, 'web')
    expect((await web.run('auth.signOutProof', {})).signOutProof).toBeNull()
    const app = await appSession(maya.userId)
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [app.sessionId])
    expect((await app.run('auth.signOutProof', {})).signOutProof).toBeNull()
    expect(await db.query(`SELECT 1 FROM sign_out_proofs`)).toEqual([])
  })

  it('keeps only the latest three proofs of a session', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    for (let i = 0; i < 5; i++) await register(s)
    expect(await db.query(`SELECT 1 FROM sign_out_proofs`)).toHaveLength(3)
  })

  it('never exceeds the session’s own refresh expiry', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await db.query(`UPDATE auth_sessions SET refresh_expires_at = now() + interval '2 days' WHERE id = $1`, [s.sessionId])
    const minted = await register(s)
    expect(new Date(minted.expiresAt).getTime()).toBeLessThan(Date.now() + 3 * 86_400_000)
  })
})

describe('redeeming (offline sign-out finishing after reconnect)', () => {
  it('signs out exactly that session, unlinks exactly that registration, and nothing else', async () => {
    const maya = await makeUser('Maya')
    const dana = await makeUser('Dana')
    const mine = await appSession(maya.userId)
    const second = await appSession(maya.userId)
    const hers = await appSession(dana.userId)
    const proof = await register(mine)
    await register(hers, T2)
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    expect(await alive(mine.session.token)).toBe(false)
    expect(await alive(second.session.token)).toBe(true)
    expect(await alive(hers.session.token)).toBe(true)
    expect((await devices()).map((d) => d.token)).toEqual([T2])
    expect((await db.query<{ used: boolean }>(`SELECT used_at IS NOT NULL AS used FROM sign_out_proofs WHERE id = $1`, [proof.proof.split('-')[0]]))[0].used).toBe(true)
  })

  it('duplicate and concurrent deliveries are harmless', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const proof = await register(s)
    const results = await Promise.all([anon('auth.signOutWithProof', { proof: proof.proof }), anon('auth.signOutWithProof', { proof: proof.proof })])
    expect(results).toEqual([{ ok: true }, { ok: true }])
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    expect(await alive(s.session.token)).toBe(false)
  })

  it('a duplicate after the same account registered again and signed in fresh cannot touch the new registration or session', async () => {
    const maya = await makeUser('Maya')
    const old = await appSession(maya.userId)
    const proof = await register(old)
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    const fresh = await appSession(maya.userId)
    await register(fresh)
    const before = await devices()
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    expect(await devices()).toEqual(before)
    expect(await alive(fresh.session.token)).toBe(true)
  })

  it('a session that is already gone is a quiet success', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const proof = await register(s)
    await db.query(`DELETE FROM auth_sessions WHERE id = $1`, [s.sessionId])
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    expect(await devices()).toEqual([])
  })
})

describe('terminal refusal', () => {
  it('refuses a malformed, unknown, wrong-secret or expired proof the same way, changing nothing', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const proof = await register(s)
    const [id] = proof.proof.split('-')
    const wrong = `${id}-${'0'.repeat(64)}`
    const unknown = `sop_${'1'.repeat(32)}-${'2'.repeat(64)}`
    for (const bad of ['', 'x', proof.proof.toUpperCase(), `${proof.proof}0`, wrong, unknown]) {
      expect(await anon('auth.signOutWithProof', { proof: bad }).catch((e) => e)).toMatchObject(refused)
    }
    await db.query(`UPDATE sign_out_proofs SET expires_at = now() - interval '1 second'`)
    const expired = await anon('auth.signOutWithProof', { proof: proof.proof }).catch((e) => e)
    expect(expired).toMatchObject(refused)
    expect((await anon('auth.signOutWithProof', { proof: wrong }).catch((e) => e)).message).toBe(expired.message)
    expect(await alive(s.session.token)).toBe(true)
    expect(await devices()).toHaveLength(1)
  })

  it('an expired proof is cleaned up by the hourly prune, as is a used one a day later', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await register(s)
    await db.query(`UPDATE sign_out_proofs SET expires_at = now() - interval '2 days'`)
    await register(s, T2)
    await pruneSessions(db)
    expect(await db.query(`SELECT 1 FROM sign_out_proofs WHERE expires_at < now()`)).toEqual([])
    const live = await db.query<{ id: string }>(`SELECT id FROM sign_out_proofs`)
    expect(live).toHaveLength(1)
    await db.query(`UPDATE sign_out_proofs SET used_at = now() - interval '2 days'`)
    await pruneSessions(db)
    expect(await db.query(`SELECT 1 FROM sign_out_proofs`)).toEqual([])
  })
})

describe('wrong purpose', () => {
  it('a proof is not a session: not a bearer, not a refresh token, not a sign-out token', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const { proof } = await register(s)
    expect(await authForToken(db, proof)).toBeNull()
    expect(await anon('auth.refresh', { refreshToken: proof }).catch((e) => e)).toMatchObject({ code: 'unauthorized' })
    await anon('auth.signOut', { token: proof, deviceToken: T1 })
    expect(await alive(s.session.token)).toBe(true)
    expect(await devices()).toHaveLength(1)
    expect(await db.query(`SELECT 1 FROM sign_out_proofs WHERE used_at IS NOT NULL`)).toEqual([])
  })

  it('a session’s own access or refresh token is not a proof', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await register(s)
    for (const token of [s.session.token, s.session.refreshToken]) {
      expect(await anon('auth.signOutWithProof', { proof: token }).catch((e) => e)).toMatchObject(refused)
    }
    expect(await alive(s.session.token)).toBe(true)
  })

  it('a proof cannot sign out another user’s session or unlink another user’s device, even with a crafted binding', async () => {
    const maya = await makeUser('Maya')
    const dana = await makeUser('Dana')
    const m = await appSession(maya.userId)
    const d = await appSession(dana.userId)
    await register(d, T2)
    const proof = await register(m, T1)
    await db.query(`UPDATE sign_out_proofs SET device_registration = (SELECT registration FROM devices WHERE token = $1) WHERE id = $2`, [T2, proof.proof.split('-')[0]])
    await anon('auth.signOutWithProof', { proof: proof.proof })
    expect(await alive(d.session.token)).toBe(true)
    expect((await devices()).map((x) => x.token)).toEqual([T1, T2].sort())
  })
})

describe('re-registration makes older proofs unable to remove the newer row', () => {
  it('same account registers the device again: the old proof still signs the session out but leaves the new registration', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const old = await register(s)
    const newer = await register(s)
    const [{ registration }] = await devices()
    expect(await anon('auth.signOutWithProof', { proof: old.proof })).toEqual({ ok: true })
    expect(await devices()).toEqual([{ token: T1, user_id: maya.userId, registration }])
    expect(await alive(s.session.token)).toBe(false)
    expect(newer.proof).not.toBe(old.proof)
  })

  it('a different account takes the device over: the first account’s proof signs out only the first session', async () => {
    const maya = await makeUser('Maya')
    const dana = await makeUser('Dana')
    const m = await appSession(maya.userId)
    const d = await appSession(dana.userId)
    const mine = await register(m)
    await register(d)
    const [before] = await devices()
    expect(before.user_id).toBe(dana.userId)
    await anon('auth.signOutWithProof', { proof: mine.proof })
    expect(await devices()).toEqual([before])
    expect(await alive(m.session.token)).toBe(false)
    expect(await alive(d.session.token)).toBe(true)
  })

  it('a registration that lands while the retry is already running is not removed', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const proof = await register(s)
    let landed = false
    hooks.wrap = (t) => ({
      query: (async (text: string, params?: unknown[]) => {
        const rows = await t.query(text, params as never)
        if (!landed && /FROM sign_out_proofs WHERE id = \$1 FOR UPDATE/.test(text)) {
          landed = true
          await t.query(`UPDATE devices SET registration = 'newer-registration', last_seen_at = now() WHERE token = $1`, [T1])
        }
        return rows
      }) as Db['query'],
    })
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    expect(landed).toBe(true)
    expect(await devices()).toEqual([{ token: T1, user_id: maya.userId, registration: 'newer-registration' }])
    expect(await alive(s.session.token)).toBe(false)
  })
})

describe('no credential leakage', () => {
  it('replies carry only the proof, and no table keeps the proof secret or a retained token', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const registered = await s.run('devices.register', { token: T1, environment: 'sandbox' })
    const secret = registered.signOutProof.proof.split('-')[1]
    expect(JSON.stringify(registered)).not.toContain(s.session.token)
    expect(JSON.stringify(registered)).not.toContain(s.session.refreshToken)
    const reply = await anon('auth.signOutWithProof', { proof: registered.signOutProof.proof })
    expect(reply).toEqual({ ok: true })
    const dump = JSON.stringify(await Promise.all(['sign_out_proofs', 'auth_sessions', 'devices', 'notifications'].map((t) => db.query(`SELECT * FROM ${t}`))))
    expect(dump).not.toContain(secret)
    expect(dump).not.toContain(registered.signOutProof.proof)
    const err = await anon('auth.signOutWithProof', { proof: `sop_${'3'.repeat(32)}-${secret}` }).catch((e) => e)
    expect(JSON.stringify({ message: err.message, details: err.details })).not.toContain(secret)
  })
})

describe('issuance cannot be mixed up between sessions or overlapping registrations', () => {
  it('a registration that replaces the row between the write and the mint is never what the proof removes', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    hooks.wrap = (t) => {
      let raced = false
      return {
        query: (async (text: string, params?: unknown[]) => {
          if (!raced && /pg_advisory_xact_lock/.test(text)) {
            raced = true
            await t.query(`UPDATE devices SET registration = 'overlapping-registration', registration_session = 'ses_other' WHERE token = $1`, [T1])
          }
          return t.query(text, params as never)
        }) as Db['query'],
      }
    }
    const proof = await register(s)
    hooks.wrap = null
    const [bound] = await db.query<{ r: string | null }>(`SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1`, [proof.proof.split('-')[0]])
    expect(bound.r).toBeTruthy()
    expect(bound.r).not.toBe('overlapping-registration')
    expect(await anon('auth.signOutWithProof', { proof: proof.proof })).toEqual({ ok: true })
    expect(await devices()).toEqual([{ token: T1, user_id: maya.userId, registration: 'overlapping-registration' }])
    expect(await alive(s.session.token)).toBe(false)
  })

  it('a session never binds a device another session of the same user registered, but binds its own', async () => {
    const maya = await makeUser('Maya')
    const first = await appSession(maya.userId)
    const second = await appSession(maya.userId)
    await register(first)
    const [{ registration }] = await devices()
    const crossed = (await second.run('auth.signOutProof', { deviceToken: T1 })).signOutProof
    expect((await db.query<{ r: string | null }>(`SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1`, [crossed.proof.split('-')[0]]))[0].r).toBeNull()
    expect(await anon('auth.signOutWithProof', { proof: crossed.proof })).toEqual({ ok: true })
    expect(await devices()).toEqual([{ token: T1, user_id: maya.userId, registration }])
    expect(await alive(second.session.token)).toBe(false)
    const own = (await first.run('auth.signOutProof', { deviceToken: T1 })).signOutProof
    expect((await db.query<{ r: string | null }>(`SELECT device_registration AS r FROM sign_out_proofs WHERE id = $1`, [own.proof.split('-')[0]]))[0].r).toBe(registration)
  })

  it('the registration remembers which session wrote it, and a later registration by another session replaces it', async () => {
    const maya = await makeUser('Maya')
    const first = await appSession(maya.userId)
    const second = await appSession(maya.userId)
    await register(first)
    expect((await db.query<{ s: string }>(`SELECT registration_session AS s FROM devices`))[0].s).toBe(first.sessionId)
    await register(second)
    expect((await db.query<{ s: string }>(`SELECT registration_session AS s FROM devices`))[0].s).toBe(second.sessionId)
  })
})

describe('an old immediate sign-out cannot unlink a newer same-user registration', () => {
  it('the legacy request with a device token only unlinks a registration its own session wrote', async () => {
    const maya = await makeUser('Maya')
    const old = await appSession(maya.userId)
    const fresh = await appSession(maya.userId)
    await register(old)
    await register(fresh)
    const before = await devices()
    await anon('auth.signOut', { token: old.session.refreshToken, deviceToken: T1 })
    expect(await alive(old.session.token)).toBe(false)
    expect(await alive(fresh.session.token)).toBe(true)
    expect(await devices()).toEqual(before)
    await anon('auth.signOut', { token: fresh.session.refreshToken, deviceToken: T1 })
    expect(await devices()).toEqual([])
  })

  it('a session-only legacy request never touches a device, and a row from before sessions were recorded is still removed', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await register(s)
    await anon('auth.signOut', { token: s.session.refreshToken })
    expect(await devices()).toHaveLength(1)
    const again = await appSession(maya.userId)
    await db.query(`UPDATE devices SET registration_session = NULL, registration = NULL`)
    await anon('auth.signOut', { token: again.session.refreshToken, deviceToken: T1 })
    expect(await devices()).toEqual([])
  })
})

describe('registering cannot resurrect the registration of a session that was signed out first', () => {
  it('a register authenticated before the revoke but written after it is refused and writes nothing', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [s.sessionId])
    expect(await s.run('devices.register', { token: T1, environment: 'sandbox' }).catch((e) => e)).toMatchObject({ code: 'unauthorized', details: { reason: 'session_expired' } })
    expect(await devices()).toEqual([])
    expect(await db.query(`SELECT 1 FROM sign_out_proofs`)).toEqual([])
  })

  it('an expired session is refused the same way', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await db.query(`UPDATE auth_sessions SET access_expires_at = now() - interval '1 second' WHERE id = $1`, [s.sessionId])
    expect(await s.run('devices.register', { token: T1, environment: 'sandbox' }).catch((e) => e)).toMatchObject({ code: 'unauthorized' })
    expect(await devices()).toEqual([])
  })

  it('a refused register leaves a registration the session wrote earlier exactly as it was', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    await register(s)
    const before = await devices()
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [s.sessionId])
    await s.run('devices.register', { token: T1, environment: 'sandbox' }).catch(() => undefined)
    expect(await devices()).toEqual(before)
  })

  it('the write happens in one transaction that first share-locks the exact session row, ahead of the device row', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const log: string[] = []
    hooks.wrap = (t) => ({ query: (async (text: string, params?: unknown[]) => { log.push(text); return t.query(text, params as never) }) as Db['query'] })
    await register(s)
    const lock = log.findIndex((q) => /FROM auth_sessions WHERE id = \$1 AND user_id = \$2 AND revoked_at IS NULL AND access_expires_at > now\(\) FOR SHARE$/.test(q))
    const write = log.findIndex((q) => /INSERT INTO devices/.test(q))
    const mintLock = log.findIndex((q) => /pg_advisory_xact_lock/.test(q))
    expect(lock).toBe(0)
    expect(write).toBeGreaterThan(lock)
    expect(mintLock).toBeGreaterThan(write)
  })

  it('a live session, app or web, still registers; only the app session gets a proof', async () => {
    const maya = await makeUser('Maya')
    const app = await appSession(maya.userId)
    const web = await appSession(maya.userId, 'web')
    expect((await register(app)).proof).toMatch(/^sop_/)
    expect((await web.run('devices.register', { token: T2, environment: 'sandbox' })).signOutProof).toBeNull()
    expect((await devices()).map((d) => d.token)).toEqual([T1, T2].sort())
  })
})

describe('a registration whose session is gone is swept by the hourly prune', () => {
  it('removes rows of revoked or deleted sessions, keeps live, newer-session and pre-session rows', async () => {
    const maya = await makeUser('Maya')
    const dana = await makeUser('Dana')
    const dead = await appSession(maya.userId)
    const gone = await appSession(maya.userId)
    const live = await appSession(dana.userId)
    const tokens = ['c', 'd', 'e', 'f'].map((c) => c.repeat(64))
    await register(dead, T1)
    await register(gone, T2)
    await register(live, tokens[0])
    await db.query(`INSERT INTO devices (id, user_id, token, environment) VALUES ('dev_legacy', $1, $2, 'sandbox')`, [maya.userId, tokens[1]])
    await db.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id = $1`, [dead.sessionId])
    await db.query(`DELETE FROM auth_sessions WHERE id = $1`, [gone.sessionId])
    await pruneSessions(db)
    expect((await devices()).map((d) => d.token)).toEqual([tokens[0], tokens[1]].sort())
  })

  it('a registration that a lost response left behind after sign-out is removed, while the proof alone could not', async () => {
    const maya = await makeUser('Maya')
    const s = await appSession(maya.userId)
    const first = await register(s)
    await s.run('devices.register', { token: T1, environment: 'sandbox' })
    expect(await anon('auth.signOutWithProof', { proof: first.proof })).toEqual({ ok: true })
    expect(await devices()).toHaveLength(1)
    await pruneSessions(db)
    expect(await devices()).toEqual([])
  })
})

