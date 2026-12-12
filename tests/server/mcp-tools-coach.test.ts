import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { verifyToken } from '@/server/mcp/auth'
import { oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { mintOAuthToken } from './mcp-oauth-mint'
import { signDraft } from '@/server/mcp/drafts'
import {
  COACH_AVAILABILITY_SET_DESC,
  coachToolCommands,
  coachToolRoles,
  runCoachTool,
  type McpToolAuth,
  type McpToolDeps,
} from '@/server/mcp/tools/coach'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'

beforeEach(async () => { dropOAuthAuthCache(); await resetDb() })

const SECRET = 'test-draft-secret-0123456789abcdef'
const deps: McpToolDeps = { db, draftSecret: SECRET }

async function coachAuth(scopes: string[] = ['read', 'write'], roles: string[] = ['coach']) {
  const coach = await makeProvider('Coach Alex')
  const { token } = await mintOAuthToken(coach, scopes.join(' '), { name: 'Claude', roles, scopes })
  return { coach, auth: { token } as McpToolAuth }
}

async function playerAuth() {
  const player = await makeUser('Maya')
  const { token } = await mintOAuthToken(player, 'read write', { name: 'Claude', roles: ['player'], scopes: ['read', 'write'] })
  return { player, auth: { token } as McpToolAuth }
}

/** A 1:1 coach↔client thread: free group series, client books, coach opens the 1:1. */
async function directThread() {
  const { coach, auth } = await coachAuth()
  const client = await makeUser('Sam')
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
  await as(client)('bookings.create', { sessionId })
  const { threadId } = await as(coach)('messages.start', { playerId: client.playerId })
  return { coach, auth, client, threadId }
}

const auditRows = (userId: string) =>
  db.query<{ tool: string; status: string; reason: string | null }>(
    `SELECT tool, status, error_reason AS reason FROM assistant_audit_log WHERE user_id = $1 AND tool != 'oauth' ORDER BY created_at`, [userId])

describe('coach tool registry', () => {
  it('covers every registered tool with a role map and an allowlisted command', async () => {
    expect(new Set(Object.keys(coachToolRoles))).toEqual(new Set(Object.keys(coachToolCommands)))
    const allowed = new Set([
      'sessions.list', 'clients.list', 'availability.days', 'messages.threads', 'messages.read',
      'messages.send', 'hours.set', 'offerings.create', 'sessions.move', 'availability.add', 'availability.block',
    ])
    for (const [tool, command] of Object.entries(coachToolCommands)) {
      expect(coachToolRoles[tool]).toEqual(['coach'])
      expect(allowed.has(command)).toBe(true)
      // every mapped tool dispatches (bad auth proves the runner exists)
      await expect(runCoachTool(deps, tool, {}, undefined)).rejects.not.toMatchObject({ details: { reason: 'unknown_tool' } })
    }
    expect(Object.keys(coachToolRoles)).toHaveLength(11)
  })

  it('registers no delete, payment, account or role-change command', () => {
    for (const command of Object.values(coachToolCommands)) {
      expect(command).not.toMatch(/delete|remove|pay|payout|checkout|money|order|account|auth|provider\.setup|join|leave|waive/i)
    }
  })

  it('rejects unknown tools with 404 unknown_tool', async () => {
    const { auth } = await coachAuth()
    await expect(runCoachTool(deps, 'coach_delete_everything', {}, auth)).rejects.toMatchObject({
      code: 'not_found', details: { reason: 'unknown_tool' },
    })
  })

  it('says availability_set REPLACES THE WHOLE WEEK', () => {
    expect(COACH_AVAILABILITY_SET_DESC).toMatch(/REPLACES THE WHOLE WEEK/)
  })
})

describe('coach auth denials', () => {
  it('refuses calls without a token (401)', async () => {
    await expect(runCoachTool(deps, 'coach_schedule_list', {}, undefined)).rejects.toMatchObject({
      code: 'unauthorized', details: { reason: 'unauthorized' },
    })
    await expect(runCoachTool(deps, 'coach_schedule_list', {}, { token: 'garbage' })).rejects.toMatchObject({
      code: 'unauthorized',
    })
  })

  it('refuses write tools on a read-only grant (403 insufficient_scope, audited)', async () => {
    const { coach, auth } = await coachAuth(['read'], ['coach'])
    await expect(runCoachTool(deps, 'coach_availability_set', { hours: [] }, auth)).rejects.toMatchObject({
      code: 'forbidden', details: { reason: 'insufficient_scope' },
    })
    expect(await auditRows(coach.userId)).toMatchObject([{ tool: 'coach_availability_set', status: 'denied', reason: 'missing_scope:write' }])
  })

  it('refuses players on coach tools (403 wrong_role, audited)', async () => {
    const { player, auth } = await playerAuth()
    await expect(runCoachTool(deps, 'coach_schedule_list', {}, auth)).rejects.toMatchObject({
      code: 'forbidden', details: { reason: 'wrong_role' },
    })
    expect(await auditRows(player.userId)).toMatchObject([{ tool: 'coach_schedule_list', status: 'denied', reason: 'wrong_role' }])
  })

  it('refuses a coach whose grant lacks the coach role', async () => {
    const { auth } = await coachAuth(['read', 'write'], ['player'])
    await expect(runCoachTool(deps, 'coach_schedule_list', {}, auth)).rejects.toMatchObject({
      details: { reason: 'wrong_role' },
    })
  })

  it('refuses minors (403 minor_consent_required)', async () => {
    const { coach, auth } = await coachAuth()
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [coach.userId])
    await expect(runCoachTool(deps, 'coach_schedule_list', {}, auth)).rejects.toMatchObject({
      code: 'forbidden', details: { reason: 'minor_consent_required' },
    })
  })
})

describe('coach reads', () => {
  it('lists upcoming sessions with seats and waitlist', async () => {
    const coach = await makeProvider('Coach Bo')
    const { token } = await mintOAuthToken(coach, 'read write', { name: 'Claude', roles: ['coach'], scopes: ['read', 'write'] })
    await makeSeries(coach, { capacity: 4 })
    const out = (await runCoachTool(deps, 'coach_schedule_list', {}, { token })) as {
      sessions: { sessionId: string; title: string; seatsTaken: number; capacity: number; waitlistCount: number }[]
    }
    expect(out.sessions.length).toBeGreaterThan(0)
    expect(out.sessions[0]).toMatchObject({ title: 'Clinic', seatsTaken: 0, capacity: 4, waitlistCount: 0 })
  })

  it('lists students after a booking', async () => {
    const { coach, auth } = await coachAuth()
    const client = await makeUser('Sam')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    await as(client)('bookings.create', { sessionId })
    const out = (await runCoachTool(deps, 'coach_students_list', {}, auth)) as { clients: { playerName: string }[] }
    expect(out.clients.map((c) => c.playerName)).toContain('Sam')
  })

  it('reads availability day by day and refuses ranges over 42 days', async () => {
    const { auth } = await coachAuth()
    const out = (await runCoachTool(deps, 'coach_open_slots', { from: inDays(1), to: inDays(7) }, auth)) as { days: unknown[] }
    expect(out.days).toHaveLength(7)
    await expect(runCoachTool(deps, 'coach_open_slots', { from: inDays(1), to: inDays(60) }, auth)).rejects.toMatchObject({
      code: 'bad_request', details: { reason: 'range_too_wide' },
    })
  })

  it('lists message threads', async () => {
    const { coach, auth, threadId } = await directThread()
    await as(coach)('messages.send', { threadId, body: 'welcome' })
    const out = (await runCoachTool(deps, 'coach_messages_list', {}, auth)) as { threads: { id: string }[] }
    expect(out.threads.map((t) => t.id)).toContain(threadId)
  })
})

describe('coach message draft + send', () => {
  it('drafts against a real thread and sends with the client marker in sent_via only', async () => {
    const { coach, auth, threadId } = await directThread()
    const draft = (await runCoachTool(deps, 'coach_message_draft', { threadId, body: 'See you Saturday' }, auth)) as {
      draftId: string; preview: { threadId: string; title: string; body: string }; warnings: string[]
    }
    expect(draft.draftId).toContain('.')
    expect(draft.preview).toMatchObject({ threadId, title: 'Sam', body: 'See you Saturday' })
    expect(draft.warnings).toEqual([])
    const sent = (await runCoachTool(deps, 'coach_message_send', { threadId, body: 'See you Saturday', draftId: draft.draftId }, auth)) as {
      messageId: string; createdAt: Date
    }
    expect(sent.messageId).toBeTruthy()
    const [row] = await db.query<{ body: string; via: string | null }>(
      `SELECT body, sent_via AS via FROM messages WHERE id = $1`, [sent.messageId])
    expect(row.body).toBe('See you Saturday')
    expect(row.via).toBe('mcp:Claude')
    expect(await auditRows(coach.userId)).toContainEqual(
      expect.objectContaining({ tool: 'coach_message_send', status: 'ok' }))
  })

  it('refuses drafts for foreign and missing threads', async () => {
    const { auth } = await directThread()
    const stranger = await makeProvider('Coach Zee')
    await mintOAuthToken(stranger, 'read write', { name: 'Claude', roles: ['coach'], scopes: ['read', 'write'] })
    await makeSeries(stranger, { capacity: 4 })
    const outsider = await makeUser('Out')
    const { sessionIds: [sid] } = await makeSeries(stranger, { capacity: 4 })
    await as(outsider)('bookings.create', { sessionId: sid })
    const { threadId: foreign } = await as(stranger)('messages.start', { playerId: outsider.playerId })
    await expect(runCoachTool(deps, 'coach_message_draft', { threadId: foreign, body: 'hi' }, auth)).rejects.toSatisfy(
      (e: { code: string }) => e.code === 'not_found' || e.code === 'forbidden',
    )
    await expect(runCoachTool(deps, 'coach_message_draft', { threadId: 'th_nope', body: 'hi' }, auth)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('enforces draft-first send: missing, tampered, expired and mismatched drafts', async () => {
    const { auth, threadId } = await directThread()
    const send = (args: unknown) => runCoachTool(deps, 'coach_message_send', args, auth)
    await expect(send({ threadId, body: 'hi' })).rejects.toMatchObject({
      code: 'bad_request', details: { reason: 'invalid_input' },
    })
    const userId = await authUser(auth)
    const tampered = signDraft('other-secret', { threadId, userId, body: 'hi' })
    await expect(send({ threadId, body: 'hi', draftId: tampered })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_required' },
    })
    await expect(send({ threadId, body: 'hi', draftId: 'garbage' })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_required' },
    })
    const expired = signDraft(SECRET, { threadId, userId, body: 'hi' }, -1)
    await expect(send({ threadId, body: 'hi', draftId: expired })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_expired' },
    })
    const exact = signDraft(SECRET, { threadId, userId, body: 'hi' })
    await expect(send({ threadId, body: 'hi!', draftId: exact })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_mismatch' },
    })
    const otherThread = signDraft(SECRET, { threadId: 'th_other', userId, body: 'hi' })
    await expect(send({ threadId, body: 'hi', draftId: otherThread })).rejects.toMatchObject({
      code: 'conflict', details: { reason: 'draft_mismatch' },
    })
  })

  it('caps sends at 30 per day with 429', async () => {
    const { coach, auth, threadId } = await directThread()
    const userId = await authUser(auth)
    await db.query(
      `INSERT INTO assistant_audit_log (id, grant_id, user_id, tool, command, input_hash, status)
       SELECT 'asm-cap-' || g, NULL, $1, 'coach_message_send', 'messages.send', 'h', 'ok' FROM generate_series(1, 30) g`,
      [coach.userId])
    const draft = signDraft(SECRET, { threadId, userId, body: 'one more' })
    await expect(runCoachTool(deps, 'coach_message_send', { threadId, body: 'one more', draftId: draft }, auth)).rejects.toMatchObject({
      code: 'rate_limited', details: { reason: 'rate_limited' },
    })
  })
})

async function authUser(auth: McpToolAuth): Promise<string> {
  return (await verifyToken(db, auth.token!, oauthTokenSource(db)))!.userId
}

describe('coach availability + lessons', () => {
  it('replaces the whole week and returns before + after', async () => {
    const { auth } = await coachAuth()
    const out = (await runCoachTool(deps, 'coach_availability_set', {
      hours: [
        { weekday: 1, startTime: '09:00', endTime: '12:00', courtId: null },
        { weekday: 3, startTime: '14:00', endTime: '18:00', courtId: null },
      ],
      gapMinutes: 15,
    }, auth)) as { before: { hours: unknown[] }; after: { hours: { weekday: number }[]; gapMinutes: number } }
    expect(out.before.hours).toEqual([])
    expect(out.after.gapMinutes).toBe(15)
    expect(out.after.hours.map((h) => h.weekday)).toEqual([1, 3])
  })

  it('creates a lesson and refuses invite-targeted extras', async () => {
    const { auth } = await coachAuth()
    const out = (await runCoachTool(deps, 'coach_lesson_create', {
      kind: 'private', startDate: inDays(2), startTime: '18:00', durationMinutes: 60,
    }, auth)) as { offeringId: string; sessionsCreated: number; overlaps: unknown }
    expect(out.offeringId).toBeTruthy()
    expect(out.sessionsCreated).toBe(1)
    await expect(runCoachTool(deps, 'coach_lesson_create', {
      kind: 'private', startDate: inDays(2), startTime: '18:00', durationMinutes: 60, forPlayerId: 'ply_x',
    }, auth)).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'invalid_input' } })
    await expect(runCoachTool(deps, 'coach_lesson_create', {
      kind: 'group', startDate: inDays(2), startTime: '18:00', durationMinutes: 60,
    }, auth)).rejects.toMatchObject({ code: 'bad_request', details: { field: 'capacity' } })
  })

  it('reschedules a session and notifies, requiring at least one change', async () => {
    const { coach, auth } = await coachAuth()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const out = (await runCoachTool(deps, 'coach_lesson_reschedule', { sessionId, date: inDays(4) }, auth)) as {
      sessionId: string; moved: boolean; notifiedCount: number
    }
    expect(out).toMatchObject({ sessionId, moved: true, notifiedCount: 0 })
    await expect(runCoachTool(deps, 'coach_lesson_reschedule', { sessionId }, auth)).rejects.toMatchObject({
      code: 'bad_request', details: { reason: 'invalid_input' },
    })
    await expect(runCoachTool(deps, 'coach_lesson_reschedule', { sessionId, date: inDays(4), priceCents: 100 }, auth)).rejects.toMatchObject({
      code: 'bad_request', details: { reason: 'invalid_input' },
    })
  })

  it('refuses rescheduling a foreign session', async () => {
    const { auth } = await coachAuth()
    const other = await makeProvider('Coach Zee')
    const { sessionIds: [foreign] } = await makeSeries(other, { capacity: 4 })
    await expect(runCoachTool(deps, 'coach_lesson_reschedule', { sessionId: foreign, date: inDays(4) }, auth)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('adds and blocks a time slot like the Day/Week menu', async () => {
    const { coach, auth } = await coachAuth()
    await db.query(`UPDATE providers SET private_minutes = 60 WHERE id = $1`, [coach.providerId])
    await db.query(`INSERT INTO courts (id, provider_id, name) VALUES ($1, $2, 'Studio')`, [newId('crt'), coach.providerId])
    const date = inDays(5)
    const added = (await runCoachTool(deps, 'coach_time_add', {
      date, startsAt: `${date}T20:00:00Z`, endsAt: `${date}T21:00:00Z`, recurrence: 'once',
    }, auth)) as { revision: number; days: { date: string }[] }
    expect(added.revision).toBeGreaterThanOrEqual(0)
    expect(added.days.map((d) => d.date)).toContain(date)
    const blocked = (await runCoachTool(deps, 'coach_time_block', {
      date, startsAt: `${date}T22:00:00Z`, endsAt: `${date}T23:00:00Z`, recurrence: 'once', note: 'dentist',
    }, auth)) as { revision: number }
    expect(blocked.revision).toBeGreaterThan(added.revision)
  })

  it('refuses coach time tools for hitter-only providers', async () => {
    const hitter = await makeProvider('Hit Pat', { coaching: false, hitting: true })
    const { token } = await mintOAuthToken(hitter, 'read write', { name: 'Claude', roles: ['hitter'], scopes: ['read', 'write'] })
    const date = inDays(5)
    await expect(runCoachTool(deps, 'coach_time_add', {
      date, startsAt: `${date}T20:00:00Z`, endsAt: `${date}T21:00:00Z`, recurrence: 'once',
    }, { token })).rejects.toMatchObject({ details: { reason: 'wrong_role' } })
  })

  it('caps writes at 60 per hour with 429', async () => {
    const { coach, auth } = await coachAuth()
    await db.query(
      `INSERT INTO assistant_audit_log (id, grant_id, user_id, tool, command, input_hash, status)
       SELECT 'asm-wcap-' || g, NULL, $1, 'coach_availability_set', 'hours.set', 'h', 'ok' FROM generate_series(1, 60) g`,
      [coach.userId])
    await expect(runCoachTool(deps, 'coach_availability_set', { hours: [] }, auth)).rejects.toMatchObject({
      code: 'rate_limited',
    })
  })
})
