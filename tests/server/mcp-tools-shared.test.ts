import { beforeEach, describe, expect, it } from 'vitest'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { authorizeMcpTool, logToolCall, verifyToken,
  sessionTokenSourceForTests,
} from '@/server/mcp/auth'
import { hashBody, signDraft, verifyDraft } from '@/server/mcp/drafts'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

beforeEach(resetDb)

const SECRET = 'test-secret-for-shared-bank'

describe('stateless draft tokens', () => {
  it('round-trips a matching draft', () => {
    const token = signDraft(SECRET, { threadId: 'th_1', userId: 'usr_1', body: 'hello' })
    const verdict = verifyDraft(SECRET, token, { threadId: 'th_1', userId: 'usr_1', body: 'hello' })
    expect(verdict.ok).toBe(true)
    if (verdict.ok) expect(verdict.claim).toMatchObject({ threadId: 'th_1', userId: 'usr_1', bodyHash: hashBody('hello') })
  })

  it('rejects tampered bodies, threads, users, signatures and malformed tokens without throwing', () => {
    const token = signDraft(SECRET, { threadId: 'th_1', userId: 'usr_1', body: 'hello' })
    expect(verifyDraft(SECRET, token, { threadId: 'th_1', userId: 'usr_1', body: 'hello!' })).toMatchObject({ ok: false, reason: 'mismatch' })
    expect(verifyDraft(SECRET, token, { threadId: 'th_2', userId: 'usr_1', body: 'hello' })).toMatchObject({ ok: false, reason: 'mismatch' })
    expect(verifyDraft(SECRET, token, { threadId: 'th_1', userId: 'usr_2', body: 'hello' })).toMatchObject({ ok: false, reason: 'mismatch' })
    expect(verifyDraft('other-secret', token, { threadId: 'th_1', userId: 'usr_1', body: 'hello' })).toMatchObject({ ok: false, reason: 'bad_signature' })
    expect(verifyDraft(SECRET, 'garbage', { threadId: 'th_1', userId: 'usr_1', body: 'hello' })).toMatchObject({ ok: false, reason: 'malformed' })
    expect(verifyDraft(SECRET, `${token}.extra`, { threadId: 'th_1', userId: 'usr_1', body: 'hello' })).toMatchObject({ ok: false, reason: 'malformed' })
  })

  it('expires after the ttl', () => {
    const token = signDraft(SECRET, { threadId: 'th_1', userId: 'usr_1', body: 'hello' }, -1)
    expect(verifyDraft(SECRET, token, { threadId: 'th_1', userId: 'usr_1', body: 'hello' })).toMatchObject({ ok: false, reason: 'expired' })
  })
})

describe('shared tool authorize/audit wrapper', () => {
  it('allows a scoped call and audits the outcome with the grant key', async () => {
    const user = await makeUser('Maya')
    await db.query(`INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'coachapp', 'CoachApp', '{read,write}', '{coach}')`, [user.userId])
    const verified = (await verifyToken(db, (await createSession(db, user.userId, 'app')).token, sessionTokenSourceForTests(db)))!
    const { grantId } = await authorizeMcpTool(db, verified, { tool: 'schedule.read', input: { a: 1 }, scopes: ['read'] })
    expect(grantId).toBe('coachapp')
    await logToolCall(db, verified, { tool: 'schedule.read', input: { a: 1 } }, 'ok')
    const [row] = await db.query<{ grant: string | null; status: string }>(
      `SELECT grant_id AS grant, status FROM assistant_audit_log WHERE user_id = $1`, [user.userId])
    expect(row).toMatchObject({ grant: 'coachapp', status: 'ok' })
  })

  it('denies a missing scope with 403 and audits the denial', async () => {
    const user = await makeUser('Maya')
    await db.query(`INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'coachapp', 'CoachApp', '{read}', '{coach}')`, [user.userId])
    const verified = (await verifyToken(db, (await createSession(db, user.userId, 'app')).token, sessionTokenSourceForTests(db)))!
    await expect(authorizeMcpTool(db, verified, { tool: 'message.send', scopes: ['write'] })).rejects.toMatchObject({
      details: { reason: 'insufficient_scope' },
    })
    const [row] = await db.query<{ reason: string | null; status: string }>(
      `SELECT error_reason AS reason, status FROM assistant_audit_log WHERE user_id = $1`, [user.userId])
    expect(row).toMatchObject({ reason: 'missing_scope:write', status: 'denied' })
  })
})
