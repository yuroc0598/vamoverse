import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { authorizeMcpTool, verifyToken } from '@/server/mcp/auth'
import { oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { createMessageDraft, sendDraftedMessage } from '@/server/mcp/tools/player'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { mintOAuthToken } from './mcp-oauth-mint'

// BLACK-BOX acceptance suite for the 6.6 connector C-frames, written from the
// criteria (frames doc section A) against Web's `connect.*` contract:
// - connect.list {} → { grants: [{ clientId, clientName, scopes, connectedAt, lastUsedAt }] }
// - connect.updateScopes { clientId, scopes } → { grant }; narrowing immediate,
//   widening refused with needs_consent (Allow flow again to widen).
// - connect.revoke { clientId } → { revoked, notice } (grant + tokens + consents at once; notice carries the disconnect copy when revoked).
// - Consent is the browser authorize URL (scope hint) + POST /api/assistant/consent.
// - C9 role copy is client-side (not covered here); per-role enforcement is.
// - sentVia rides message rows as 'mcp:<clientName>' | null (no new key).
// `connect.*` restored to literals against Web's bank 1.

beforeEach(async () => {
  dropOAuthAuthCache()
  await resetDb()
  vi.stubEnv('VAMO_CONNECTOR', '1')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

const SECRET = 'test-secret-connector-acceptance'
type Grant = { clientId: string; clientName: string; scopes: string[]; connectedAt: string; lastUsedAt: string | null }

describe('connector acceptance (C-frames)', () => {
  it('C3/C4: list shows the caller\u2019s grants only, empty for newcomers', async () => {
    const maya = await makeUser('Maya')
    const dave = await makeUser('Dave')
    const { clientId } = await mintOAuthToken(maya, 'read write', { name: 'Claude' })
    const mine = (await as(maya)('connect.list', {})) as unknown as { grants: Grant[] }
    expect(mine.grants).toHaveLength(1)
    expect(mine.grants[0]).toMatchObject({ clientId, clientName: 'Claude', scopes: ['read', 'write'] })
    expect(new Date(mine.grants[0].connectedAt).getTime()).toBeGreaterThan(0)
    const empty = (await as(dave)('connect.list', {})) as unknown as { grants: Grant[] }
    expect(empty.grants).toEqual([])
  })

  it('C10/C14: narrowing to read-only takes effect on the next call; widening needs consent', async () => {
    const maya = await makeUser('Maya')
    const { token, clientId } = await mintOAuthToken(maya, 'read write', { name: 'Claude' })
    const src = oauthTokenSource(db)
    const narrowed = (await as(maya)('connect.updateScopes', { clientId, scopes: ['read'] })) as unknown as { grant: Grant }
    expect(narrowed.grant.scopes).toEqual(['read'])
    const verified = (await verifyToken(db, token, src))!
    expect(verified.scopes).toEqual(['read'])
    await expect(
      authorizeMcpTool(db, verified, { tool: 'probe', command: 'messages.send', scopes: ['write'] }),
    ).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'insufficient_scope' }) })
    await expect(as(maya)('connect.updateScopes', { clientId, scopes: ['read', 'write'] })).rejects.toMatchObject({
      code: 'conflict',
      details: expect.objectContaining({ reason: 'needs_consent' }),
    })
  })

  it('C15: revoke cuts the agent off at once and leaves the other agent untouched', async () => {
    const maya = await makeUser('Maya')
    const a = await mintOAuthToken(maya, 'read', { name: 'Claude' })
    const b = await mintOAuthToken(maya, 'read write', { name: 'ChatGPT' })
    const src = oauthTokenSource(db)
    const done = (await as(maya)('connect.revoke', { clientId: b.clientId })) as unknown as { revoked: boolean }
    expect(done).toEqual({ revoked: true,
      notice: { title: 'Test Assistant disconnected', body: 'Access revoked — Test Assistant can no longer reach your account.' } })
    expect(await verifyToken(db, b.token, src)).toBeNull()
    expect(await verifyToken(db, a.token, src)).toMatchObject({ clientId: a.clientId, scopes: ['read'] })
    const again = (await as(maya)('connect.revoke', { clientId: b.clientId })) as unknown as { revoked: boolean }
    expect(again).toEqual({ revoked: false, notice: null })
  })

  it('C9/C10: the Allow scope hint never widens the grant', async () => {
    const maya = await makeUser('Maya')
    const narrow = await mintOAuthToken(maya, 'read', { name: 'Claude' })
    expect((await verifyToken(db, narrow.token, oauthTokenSource(db)))!.scopes).toEqual(['read'])
    const wide = await mintOAuthToken(maya, 'read write', { name: 'ChatGPT' })
    expect((await verifyToken(db, wide.token, oauthTokenSource(db)))!.scopes).toEqual(['read', 'write'])
  })

  it('C16/C17: the agent-sent label shows to the sender only', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const maya = await makeUser('Maya')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = (await as(coach)('messages.start', { playerId: maya.playerId })) as unknown as { threadId: string }
    const { token } = await mintOAuthToken(maya, 'read write', { name: 'Claude', roles: ['player'], scopes: ['read', 'write'] })
    const verified = (await verifyToken(db, token, oauthTokenSource(db)))!
    const draft = await createMessageDraft(db, verified, SECRET, 'player_message_draft', ['player'], { threadId, body: 'See you Thursday!' })
    const sent = await sendDraftedMessage(db, verified, SECRET, 'player_message_send', ['player'], { threadId, body: 'See you Thursday!', draftToken: draft.draftToken })
    const mine = (await as(maya)('messages.read', { threadId })) as unknown as { messages: { id: string; sentVia: string | null }[] }
    expect(mine.messages.find((m) => m.id === sent.messageId)).toMatchObject({ sentVia: 'mcp:Claude' })
    const theirs = (await as(coach)('messages.read', { threadId })) as unknown as { messages: { id: string; sentVia: string | null }[] }
    expect(theirs.messages.find((m) => m.id === sent.messageId)).toMatchObject({ sentVia: null })
  })

  it('C9: each role verifies with its own role for Allow copy and enforcement', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const hitter = await makeProvider('Sam Hitter', { hitting: true })
    const dave = await makeUser('Dave Kim')
    await as(dave)('family.addJunior', {
      displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
    })
    const maya = await makeUser('Maya')
    const src = oauthTokenSource(db)
    const roles = async (actor: Parameters<typeof mintOAuthToken>[0]) =>
      (await verifyToken(db, (await mintOAuthToken(actor, 'read')).token, src))!.roles
    expect(await roles(coach)).toContain('coach')
    expect(await roles(hitter)).toContain('hitter')
    expect(await roles(dave)).toContain('parent')
    expect(await roles(maya)).toContain('player')
  })
})
