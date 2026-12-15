import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { createSession } from '@/server/auth/sessions'
import { signOutSession } from '@/server/modules/users/auth'
import { actorForToken } from '@/server/auth/token-actor'
import { runCommand } from '@/server/commands/run'
import { loadActor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { ensureOAuthUser } from '@/server/mcp/oauth/users'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

beforeEach(async () => { await resetDb() })
afterEach(() => { vi.unstubAllEnvs() })

async function seedAssistantAccess(userId: string) {
  await ensureOAuthUser(db, { id: userId, email: `${userId}@example.com`, name: 'Test User' })
  await db.query(`INSERT INTO "oauthClient" ("id", "clientId", "redirectUris", "name", "scopes") VALUES ('oc_disc', 'claude', '[]', 'Claude', '["read","write"]')`)
  await db.query(`INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'claude', 'Claude', '{read,write}', '{}')`, [userId])
  await db.query(`INSERT INTO "oauthAccessToken" ("id", "token", "clientId", "userId", "expiresAt", "createdAt", "scopes") VALUES ('oat_disc', 'tok', 'claude', $1, now() + interval '1 hour', now(), '["read"]')`, [userId])
  await db.query(`INSERT INTO "oauthRefreshToken" ("id", "token", "clientId", "userId", "expiresAt", "createdAt", "scopes") VALUES ('ort_disc', 'rtok', 'claude', $1, now() + interval '1 day', now(), '["read"]')`, [userId])
  await db.query(`INSERT INTO "oauthConsent" ("id", "clientId", "userId", "scopes", "createdAt", "updatedAt") VALUES ('ocn_disc', 'claude', $1, '["read"]', now(), now())`, [userId])
  await db.query(`INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at) VALUES ($1, 'chatgpt', 'read', now() + interval '1 hour', NULL)`, [userId])
}

const access = async (userId: string) => ({
  grants: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL`, [userId]))[0].n,
  accessTokens: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "oauthAccessToken" WHERE "userId" = $1`, [userId]))[0].n,
  refreshTokens: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "oauthRefreshToken" WHERE "userId" = $1`, [userId]))[0].n,
  preapprovals: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM assistant_preapprovals WHERE user_id = $1 AND used_at IS NULL`, [userId]))[0].n,
})
const LIVE = { grants: 1, accessTokens: 1, refreshTokens: 1, preapprovals: 1 }
const DEAD = { grants: 0, accessTokens: 0, refreshTokens: 0, preapprovals: 0 }

describe('credential change disconnects assistants (build 76-2)', () => {
  it('password reset revokes grants and drops tokens', async () => {
    const holder = await makeUser('Pat Password')
    const [{ phone }] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [holder.userId])
    await as(holder)('account.setPassword', { password: 'a-long-pass-phrase-9' })
    await seedAssistantAccess(holder.userId)
    expect(await access(holder.userId)).toEqual(LIVE)
    await as(null)('auth.sendIntentCode', { phone, intent: 'resetPassword' })
    const verified = await as(null)('auth.verifyIntentCode', { phone, code: DEV_PHONE_CODE, intent: 'resetPassword' }) as unknown as { session: { token: string } }
    const actor = (await actorForToken(db, verified.session.token))!
    await runCommand('auth.completeReset', { password: 'brand-new-password-1' }, { actor, ip: '127.0.0.1', requestId: 'test', token: verified.session.token } as never)
    expect(await access(holder.userId)).toEqual(DEAD)
  })

  it('phone change revokes grants and drops tokens but keeps the session', async () => {
    const user = await makeUser('Pam Phone')
    await as(user)('account.setPassword', { password: 'a-long-pass-phrase-9' })
    await seedAssistantAccess(user.userId)
    expect(await access(user.userId)).toEqual(LIVE)
    const actor = (await loadActor(db, user.userId))!
    const sess = await createSession(db, user.userId, 'app')
    const [row] = await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`, [user.userId])
    const call = (name: string, input: unknown) =>
      runCommand(name, input, { actor, ip: '127.0.0.1', requestId: 't', token: sess.token, authSessionKey: row.id, client: 'app', authKind: 'app', authVia: 'bearer' } as never)
    await call('account.changePhoneStart', { phone: '(415) 555-0142', currentPassword: 'a-long-pass-phrase-9' })
    await call('account.changePhoneVerify', { phone: '(415) 555-0142', code: DEV_PHONE_CODE })
    expect(await access(user.userId)).toEqual(DEAD)
    const [kept] = await db.query(`SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`, [user.userId])
    expect(kept?.id).toBe(row.id)
  })

  it('plain sign-out leaves grants and tokens alone', async () => {
    const user = await makeUser('Sam Signout')
    await seedAssistantAccess(user.userId)
    expect(await access(user.userId)).toEqual(LIVE)
    const sess = await createSession(db, user.userId, 'app')
    await signOutSession(db, sess.token, null)
    expect(await access(user.userId)).toEqual(LIVE)
  })
})
