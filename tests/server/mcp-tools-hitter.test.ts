import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { verifyToken } from '@/server/mcp/auth'
import { oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { mintOAuthToken } from './mcp-oauth-mint'
import { signDraft } from '@/server/mcp/drafts'
import {
  HITTER_HOURS_SET_DESC,
  hitterToolCommands,
  hitterToolRoles,
  runHitterTool,
  type McpToolAuth,
  type McpToolDeps,
} from '@/server/mcp/tools/hitter'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'

beforeEach(async () => { dropOAuthAuthCache(); await resetDb() })

const SECRET = 'test-draft-secret-0123456789abcdef'
const deps: McpToolDeps = { db, draftSecret: SECRET }

async function hitterAuth(scopes: string[] = ['read', 'write'], roles: string[] = ['hitter']) {
  const hitter = await makeProvider('Hit Pat', { coaching: false, hitting: true })
  const { token } = await mintOAuthToken(hitter, scopes.join(' '), { name: 'Claude', roles, scopes })
  await db.query(`UPDATE providers SET hitting_minutes = 60 WHERE id = $1`, [hitter.providerId])
  return { hitter, auth: { token } as McpToolAuth }
}

async function directThread() {
  const { hitter, auth } = await hitterAuth()
  const client = await makeUser('Sam')
  const { sessionIds: [sessionId] } = await makeSeries(hitter, { capacity: 4, kind: 'hitting' })
  await as(client)('bookings.create', { sessionId })
  const { threadId } = await as(hitter)('messages.start', { playerId: client.playerId })
  return { hitter, auth, client, threadId }
}

describe('hitter tool registry', () => {
  it('covers every registered tool with a role map and an allowlisted command', async () => {
    expect(new Set(Object.keys(hitterToolRoles))).toEqual(new Set(Object.keys(hitterToolCommands)))
    const allowed = new Set([
      'sessions.list', 'availability.days', 'hours.set', 'availability.add', 'availability.block',
      'messages.threads', 'messages.read', 'messages.send',
    ])
    for (const [tool, command] of Object.entries(hitterToolCommands)) {
      expect(hitterToolRoles[tool]).toEqual(['hitter'])
      expect(allowed.has(command)).toBe(true)
      await expect(runHitterTool(deps, tool, {}, undefined)).rejects.not.toMatchObject({ details: { reason: 'unknown_tool' } })
    }
    expect(Object.keys(hitterToolRoles)).toHaveLength(8)
  })

  it('registers no delete, payment, account or role-change command', () => {
    for (const command of Object.values(hitterToolCommands)) {
      expect(command).not.toMatch(/delete|remove|pay|payout|checkout|money|order|account|auth|provider\.setup|join|leave|waive/i)
    }
  })

  it('rejects unknown tools with 404 unknown_tool', async () => {
    const { auth } = await hitterAuth()
    await expect(runHitterTool(deps, 'hitter_delete_everything', {}, auth)).rejects.toMatchObject({
      code: 'not_found', details: { reason: 'unknown_tool' },
    })
  })

  it('says hours_set REPLACES THE WHOLE WEEK', () => {
    expect(HITTER_HOURS_SET_DESC).toMatch(/REPLACES THE WHOLE WEEK/)
  })
})

describe('hitter auth denials', () => {
  it('refuses write tools on a read-only grant (403 insufficient_scope)', async () => {
    const { auth } = await hitterAuth(['read'], ['hitter'])
    await expect(runHitterTool(deps, 'hitter_hours_set', { hours: [] }, auth)).rejects.toMatchObject({
      code: 'forbidden', details: { reason: 'insufficient_scope' },
    })
  })

  it('refuses coach-only providers and players (403 wrong_role)', async () => {
    const coach = await makeProvider('Coach Alex')
    const { token } = await mintOAuthToken(coach, 'read write', { name: 'Claude', roles: ['coach'], scopes: ['read', 'write'] })
    await expect(runHitterTool(deps, 'hitter_sessions', {}, { token })).rejects.toMatchObject({
      details: { reason: 'wrong_role' },
    })
    const player = await makeUser('Maya')
    const { token: ptoken } = await mintOAuthToken(player, 'read write', { name: 'Claude', roles: ['player'], scopes: ['read', 'write'] })
    await expect(runHitterTool(deps, 'hitter_sessions', {}, { token: ptoken })).rejects.toMatchObject({
      details: { reason: 'wrong_role' },
    })
  })
})

describe('hitter tools', () => {
  it('lists hitting sessions', async () => {
    const { auth } = await hitterAuth()
    const out = (await runHitterTool(deps, 'hitter_sessions', {}, auth)) as {
      sessions: { title: string; seatsTaken: number }[]
    }
    // no series yet for this hitter: empty but well-formed
    expect(out.sessions).toEqual([])
  })

  it('lists sessions once a hitting series exists', async () => {
    const { hitter, auth } = await hitterAuth()
    await makeSeries(hitter, { capacity: 2, kind: 'hitting' })
    const out = (await runHitterTool(deps, 'hitter_sessions', {}, auth)) as { sessions: { title: string }[] }
    expect(out.sessions.length).toBeGreaterThan(0)
  })

  it('reads hitting availability and refuses ranges over 42 days', async () => {
    const { auth } = await hitterAuth()
    const out = (await runHitterTool(deps, 'hitter_availability', { from: inDays(1), to: inDays(3) }, auth)) as {
      days: unknown[]
    }
    expect(out.days).toHaveLength(3)
    await expect(runHitterTool(deps, 'hitter_availability', { from: inDays(1), to: inDays(60) }, auth)).rejects.toMatchObject({
      code: 'bad_request', details: { reason: 'range_too_wide' },
    })
  })

  it('replaces hitting hours and returns before + after', async () => {
    const { auth } = await hitterAuth()
    const out = (await runHitterTool(deps, 'hitter_hours_set', {
      hours: [{ weekday: 2, startTime: '10:00', endTime: '12:00', courtId: null }],
    }, auth)) as { before: { hours: unknown[] }; after: { hours: { weekday: number }[] } }
    expect(out.before.hours).toEqual([])
    expect(out.after.hours.map((h) => h.weekday)).toEqual([2])
  })

  it('adds and blocks a hitting slot', async () => {
    const { hitter, auth } = await hitterAuth()
    await db.query(`INSERT INTO courts (id, provider_id, name) VALUES ($1, $2, 'Studio')`, [newId('crt'), hitter.providerId])
    const date = inDays(5)
    const added = (await runHitterTool(deps, 'hitter_time_add', {
      date, startsAt: `${date}T20:00:00Z`, endsAt: `${date}T21:00:00Z`, recurrence: 'once',
    }, auth)) as { revision: number; days: { date: string }[] }
    expect(added.days.map((d) => d.date)).toContain(date)
    const blocked = (await runHitterTool(deps, 'hitter_time_block', {
      date, startsAt: `${date}T22:00:00Z`, endsAt: `${date}T23:00:00Z`, recurrence: 'once',
    }, auth)) as { revision: number }
    expect(blocked.revision).toBeGreaterThan(added.revision)
  })

  it('drafts and sends with the marker in sent_via only', async () => {
    const { auth, threadId } = await directThread()
    const draft = (await runHitterTool(deps, 'hitter_message_draft', { threadId, body: 'Courts are open' }, auth)) as {
      draftId: string; preview: { title: string; body: string }
    }
    expect(draft.preview).toMatchObject({ title: 'Sam', body: 'Courts are open' })
    const sent = (await runHitterTool(deps, 'hitter_message_send', { threadId, body: 'Courts are open', draftId: draft.draftId }, auth)) as {
      messageId: string
    }
    const [row] = await db.query<{ body: string; via: string | null }>(
      `SELECT body, sent_via AS via FROM messages WHERE id = $1`, [sent.messageId])
    expect(row.body).toBe('Courts are open')
    expect(row.via).toBe('mcp:Claude')
  })

  it('rejects tampered and mismatched drafts', async () => {
    const { auth, threadId } = await directThread()
    const userId = (await verifyToken(db, auth.token!, oauthTokenSource(db)))!.userId
    const tampered = signDraft('other-secret', { threadId, userId, body: 'hi' })
    await expect(runHitterTool(deps, 'hitter_message_send', { threadId, body: 'hi', draftId: tampered }, auth)).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_required' },
    })
    const exact = signDraft(SECRET, { threadId, userId, body: 'hi' })
    await expect(runHitterTool(deps, 'hitter_message_send', { threadId, body: 'changed', draftId: exact }, auth)).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_mismatch' },
    })
  })

  it('lists threads', async () => {
    const { hitter, auth, threadId } = await directThread()
    await as(hitter)('messages.send', { threadId, body: 'welcome' })
    const out = (await runHitterTool(deps, 'hitter_messages', {}, auth)) as { threads: { id: string }[] }
    expect(out.threads.map((t) => t.id)).toContain(threadId)
  })
})
