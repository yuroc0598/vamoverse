import { beforeEach, describe, expect, it } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import {
  assertAdultMcpActor,
  canonicalJson,
  logMcpAudit,
  MINOR_CONSENT_REQUIRED,
  verifyAdapter,
  verifyToken,
  sessionTokenSourceForTests,
} from '@/server/mcp/auth'
import { loadActor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)

const grant = (userId: string, scopes: string[] = ['read'], roles: string[] = ['player']) =>
  db.query(
    `INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'claude', 'Claude', $2, $3)`,
    [userId, scopes, roles],
  )

describe('mcp verifyToken', () => {
  it('returns null for empty, garbage and expired tokens without throwing', async () => {
    await expect(verifyToken(db, '', sessionTokenSourceForTests(db))).resolves.toBeNull()
    await expect(verifyToken(db, 'not-a-token', sessionTokenSourceForTests(db))).resolves.toBeNull()
    const user = await makeUser('Maya')
    const { token } = await createSession(db, user.userId, 'app')
    await db.query(`UPDATE auth_sessions SET access_expires_at = now() - interval '1 second'`)
    await expect(verifyToken(db, token, sessionTokenSourceForTests(db))).resolves.toBeNull()
    await expect(verifyAdapter(db)({} as Request, 'not-a-token')).resolves.toBeUndefined()
    await expect(verifyAdapter(db)({} as Request, undefined)).resolves.toBeUndefined()
  })

  it('serves identity, grant scopes, roles and expiry for a valid token', async () => {
    const coach = await makeProvider('Coach Alex')
    const { token } = await createSession(db, coach.userId, 'app')
    await grant(coach.userId, ['read', 'write'], ['coach'])
    const verified = (await verifyToken(db, token, sessionTokenSourceForTests(db)))!
    expect(verified).toMatchObject({
      sub: coach.userId,
      userId: coach.userId,
      clientId: 'claude',
      clientName: 'Claude',
      scopes: ['read', 'write'],
      roles: ['coach'],
      providerId: coach.providerId,
    })
    expect(verified.expiresAt.getTime()).toBeGreaterThan(Date.now())
    const adapted = (await verifyAdapter(db)({} as Request, token))!
    expect(adapted).toMatchObject({ token, clientId: 'claude', scopes: ['read', 'write'], userId: coach.userId })
    expect(adapted.expiresAt).toBe(Math.floor(verified.expiresAt.getTime() / 1000))
  })

  it('falls back to computed roles and empty scopes with no grant', async () => {
    const parent = await makeUser('Dave')
    await asJunior(parent)
    const verified = (await verifyToken(db, (await createSession(db, parent.userId, 'app')).token, sessionTokenSourceForTests(db)))!
    expect(verified.scopes).toEqual([])
    expect(verified.clientId).toBe('')
    expect(verified.roles).toEqual(expect.arrayContaining(['player', 'parent']))
  })

  it('keeps the token path age-free and refuses minors at the actor layer', async () => {
    const kid = await makeUser('Kid', { onboard: false })
    const { token } = await createSession(db, kid.userId, 'app')
    expect(await verifyToken(db, token, sessionTokenSourceForTests(db))).not.toBeNull()
    const actor = (await loadActor(db, kid.userId))!
    await expect(assertAdultMcpActor(db, actor)).rejects.toMatchObject({ details: { reason: MINOR_CONSENT_REQUIRED } })
    const adult = await makeUser('Maya')
    await expect(assertAdultMcpActor(db, (await loadActor(db, adult.userId))!)).resolves.toBeUndefined()
  })

  it('refuses junior-linked and underage player rows at the actor layer', async () => {
    const adult = await makeUser('Teen')
    const other = await makeUser('Guardian')
    const [junior] = await db.query<{ id: string }>(
      `INSERT INTO players (id, guardian_user_id, display_name, birth_date) VALUES ($1, $2, 'Teen Junior', CURRENT_DATE - interval '10 years') RETURNING id`,
      [newId('ply'), other.userId])
    const linked = { ...(await loadActor(db, adult.userId))!, playerId: junior.id }
    await expect(assertAdultMcpActor(db, linked)).rejects.toMatchObject({ details: { reason: MINOR_CONSENT_REQUIRED } })
    const young = await makeUser('Young')
    await db.query(`UPDATE players SET birth_date = CURRENT_DATE - interval '10 years' WHERE user_id = $1 AND guardian_user_id IS NULL`, [young.userId])
    await expect(assertAdultMcpActor(db, (await loadActor(db, young.userId))!)).rejects.toMatchObject({ details: { reason: MINOR_CONSENT_REQUIRED } })
  })

  it('writes audit rows with hashed canonical input', async () => {
    const user = await makeUser('Maya')
    await logMcpAudit(db, { userId: user.userId, tool: 'ping', status: 'ok', input: { b: 2, a: 1 } })
    const [row] = await db.query<{ hash: string; status: string; cmd: string }>(
      `SELECT input_hash AS hash, status, command AS cmd FROM assistant_audit_log WHERE user_id = $1`, [user.userId])
    expect(row).toMatchObject({ status: 'ok', cmd: '' })
    expect(row.hash).toBe('43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777')
    expect(canonicalJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}')
  })
})

async function asJunior(parent: { userId: string }) {
  const [junior] = await db.query<{ id: string }>(
    `INSERT INTO players (id, guardian_user_id, display_name, birth_date) VALUES ($1, $2, 'Noah Kim', CURRENT_DATE - interval '10 years') RETURNING id`,
    [newId('ply'), parent.userId])
  return junior
}
