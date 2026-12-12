import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { verifyToken, type VerifiedToken } from '@/server/mcp/auth'
import { oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { mintOAuthToken } from './mcp-oauth-mint'
import { signDraft } from '@/server/mcp/drafts'
import { PLAYER_TOOL_COMMANDS, playerHandlers, playerToolDefs } from '@/server/mcp/tools/player'
import type { ProviderActor } from '@/server/commands/define'
import { daysFromToday, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(async () => { dropOAuthAuthCache(); await resetDb() })

const SECRET = 'test-secret-tools-b-player'
const ctx = () => ({ db, draftSecret: SECRET })

async function verifiedAs(userId: string, scopes: string[] = ['read', 'write'], roles: string[] = ['player']): Promise<VerifiedToken> {
  const actor = await loadActor(db, userId)
  const { token } = await mintOAuthToken(actor!, scopes.join(' '), { name: 'Claude', roles, scopes })
  return (await verifyToken(db, token, oauthTokenSource(db)))!
}

const auditRows = (userId: string) =>
  db.query<{ tool: string; command: string; status: string; reason: string | null }>(
    `SELECT tool, command, status, error_reason AS reason FROM assistant_audit_log WHERE user_id = $1 AND tool != 'oauth' ORDER BY created_at`,
    [userId],
  )

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const at = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()

async function coachWithSlots() {
  const c = await makeProvider('Coach Alex', { coaching: true, hitting: true })
  await connectPayouts(c)
  await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, hitting_minutes = 60, rate_hitting_cents = 5000, timezone = $2, gap_minutes = 0 WHERE id = $1`, [c.providerId, LA])
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  await as(c)('courts.save', { name: 'Acorn Park' })
  const r = await as(c)('availability.days', { from: D, to: D, role: 'private' })
  await as(c)('availability.add', { role: 'private', date: D, startsAt: at(D, '09:00'), endsAt: at(D, '13:00'), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never)
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug
  return { c, slug }
}

async function freeGroup(coach: ProviderActor) {
  const { offering, sessionIds } = await makeSeries(coach)
  return { offering, sessionId: sessionIds[0] }
}

describe('player read tools', () => {
  it('lists lessons, threads and balance for the player role', async () => {
    const maya = await makeUser('Maya')
    const v = await verifiedAs(maya.userId)
    const lessons = (await playerHandlers.player_lessons(v, { scope: 'upcoming' }, ctx())) as unknown[]
    expect(lessons).toEqual([])
    const threads = (await playerHandlers.player_coach_threads(v, {}, ctx())) as unknown[]
    expect(threads).toEqual([])
    const balance = await playerHandlers.player_balance(v, {}, ctx())
    expect(balance).toBeNull()
    const rows = await auditRows(maya.userId)
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.status === 'ok')).toBe(true)
  })

  it('refuses the wrong role with 403 wrong_role and audits the denial', async () => {
    const coach = await makeProvider('Coach Alex')
    const v = await verifiedAs(coach.userId, ['read', 'write'], ['coach'])
    await expect(playerHandlers.player_lessons(v, { scope: 'upcoming' }, ctx())).rejects.toMatchObject({
      details: { reason: 'wrong_role' },
    })
    const [row] = await auditRows(coach.userId)
    expect(row).toMatchObject({ tool: 'player_lessons', status: 'denied', reason: 'wrong_role' })
  })

  it('reads a coach’s open slots with slot tokens', async () => {
    const { slug } = await coachWithSlots()
    const maya = await makeUser('Maya')
    const v = await verifiedAs(maya.userId)
    const open = (await playerHandlers.player_open_slots(v, { slug, role: 'private', from: D, days: 1 }, ctx())) as {
      days: { slots: { slotToken: string; startsAt: string }[] }[]
    }
    expect(open.days[0].slots.length).toBeGreaterThan(0)
    expect(typeof open.days[0].slots[0].slotToken).toBe('string')
  })
})

describe('player booking tools', () => {
  it('books a listed session and cancels it', async () => {
    const coach = await makeProvider('Coach Alex')
    const { sessionId } = await freeGroup(coach)
    const maya = await makeUser('Maya')
    const v = await verifiedAs(maya.userId)
    const booked = (await playerHandlers.player_book_session(v, { sessionId, useCredit: false }, ctx())) as {
      booking: { id: string }
      checkoutUrl: string | null
    }
    expect(booked.booking.id).toBeTruthy()
    const mine = (await playerHandlers.player_lessons(v, { scope: 'upcoming' }, ctx())) as { id: string }[]
    expect(mine.map((b) => b.id)).toContain(booked.booking.id)
    const cancelled = (await playerHandlers.player_cancel_booking(v, { bookingId: booked.booking.id }, ctx())) as {
      summary: string
    }
    expect(cancelled.summary).toBeTruthy()
  })

  it('books an open slot token', async () => {
    const { slug } = await coachWithSlots()
    const maya = await makeUser('Maya')
    const v = await verifiedAs(maya.userId)
    const open = (await playerHandlers.player_open_slots(v, { slug, role: 'private', from: D, days: 1 }, ctx())) as {
      days: { slots: { slotToken: string; startsAt: string }[] }[]
    }
    const slot = open.days[0].slots.find((s) => s.startsAt === at(D, '10:00'))!
    const booked = (await playerHandlers.player_book_slot(v, { slotToken: slot.slotToken, method: 'venmo', useCredit: false }, ctx())) as {
      booking: { id: string }
    }
    expect(booked.booking.id).toBeTruthy()
  })

  it('refuses a write tool on a read-only grant with 403 insufficient_scope', async () => {
    const coach = await makeProvider('Coach Alex')
    const { sessionId } = await freeGroup(coach)
    const maya = await makeUser('Maya')
    const v = await verifiedAs(maya.userId, ['read'], ['player'])
    await expect(playerHandlers.player_book_session(v, { sessionId, useCredit: false }, ctx())).rejects.toMatchObject({
      details: { reason: 'insufficient_scope' },
    })
    const [row] = await auditRows(maya.userId)
    expect(row).toMatchObject({ status: 'denied', reason: 'missing_scope:write' })
  })

  it('refuses to cancel another user’s booking with 403 not_your_booking', async () => {
    const coach = await makeProvider('Coach Alex')
    const { sessionId } = await freeGroup(coach)
    const maya = await makeUser('Maya')
    const dave = await makeUser('Dave')
    const booked = await as(maya)('bookings.create', { sessionId })
    const v = await verifiedAs(dave.userId)
    await expect(playerHandlers.player_cancel_booking(v, { bookingId: booked.booking.id }, ctx())).rejects.toMatchObject({
      details: { reason: 'not_your_booking' },
    })
  })
})

describe('player messaging tools', () => {
  async function connected() {
    const coach = await makeProvider('Coach Alex')
    const { sessionId } = await freeGroup(coach)
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    return { coach, maya, v: await verifiedAs(maya.userId) }
  }

  it('starts a 1:1, drafts, sends with sent_via marker and no body marker', async () => {
    const { coach, v } = await connected()
    const started = (await playerHandlers.player_message_start(v, { providerId: coach.providerId }, ctx())) as {
      threadId: string
    }
    expect(started.threadId).toBeTruthy()
    const draft = await playerHandlers.player_message_draft(v, { threadId: started.threadId, body: 'See you Tuesday!' }, ctx())
    expect(draft.draftToken).toBeTruthy()
    expect(draft.preview).toBe('See you Tuesday!')
    const sent = await playerHandlers.player_message_send(
      v,
      { threadId: started.threadId, body: 'See you Tuesday!', draftToken: draft.draftToken },
      ctx(),
    )
    expect(sent.messageId).toBeTruthy()
    const [row] = await db.query<{ body: string; sentVia: string }>(
      `SELECT body, sent_via AS "sentVia" FROM messages WHERE id = $1`,
      [sent.messageId],
    )
    expect(row.sentVia).toBe('mcp:Claude')
    expect(row.body).toBe('See you Tuesday!')
  })

  it('requires a draft preview before sending (409 draft_required)', async () => {
    const { coach, v } = await connected()
    const { threadId } = (await playerHandlers.player_message_start(v, { providerId: coach.providerId }, ctx())) as {
      threadId: string
    }
    await expect(
      playerHandlers.player_message_send(v, { threadId, body: 'no preview', draftToken: 'garbage' }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'draft_required' } })
    await expect(
      playerHandlers.player_message_send(v, { threadId, body: '  no preview  ', draftToken: '' }, ctx()),
    ).rejects.toMatchObject({ code: 'conflict' })
  })

  it('refuses a tampered body (mismatch) and an expired draft', async () => {
    const { coach, v } = await connected()
    const { threadId } = (await playerHandlers.player_message_start(v, { providerId: coach.providerId }, ctx())) as {
      threadId: string
    }
    const draft = await playerHandlers.player_message_draft(v, { threadId, body: 'hello' }, ctx())
    await expect(
      playerHandlers.player_message_send(v, { threadId, body: 'hello!', draftToken: draft.draftToken }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'draft_required' } })
    const expired = signDraft(SECRET, { threadId, userId: v.userId, body: 'hello' }, -1)
    await expect(
      playerHandlers.player_message_send(v, { threadId, body: 'hello', draftToken: expired }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'draft_expired' } })
  })

  it('refuses a thread the caller is not in', async () => {
    const { coach } = await connected()
    const stranger = await makeUser('Stranger')
    const sv = await verifiedAs(stranger.userId)
    // stranger has no connection: start refuses
    await expect(playerHandlers.player_message_start(sv, { providerId: coach.providerId }, ctx())).rejects.toMatchObject({
      code: 'forbidden',
    })
    // stranger drafts in someone else's thread: not a member (not_found, no existence leak)
    const threads = await db.query<{ id: string }>(`SELECT id FROM conversations LIMIT 1`)
    expect(threads.length).toBeGreaterThan(0)
    await expect(
      playerHandlers.player_message_draft(sv, { threadId: threads[0].id, body: 'hi' }, ctx()),
    ).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('player tool schemas and registry', () => {
  it('rejects unknown fields and oversize bodies at the schema layer', () => {
    const send = playerToolDefs.find((d) => d.name === 'player_message_send')!.inputSchema
    expect(() =>
      send.parse({ threadId: 't', body: 'hi', draftToken: 'd', waiveFee: true }),
    ).toThrow()
    expect(() => send.parse({ threadId: 't', body: 'x'.repeat(4001), draftToken: 'd' })).toThrow()
    const book = playerToolDefs.find((d) => d.name === 'player_book_session')!.inputSchema
    expect(() => book.parse({ sessionId: 's', playerIds: ['x'] })).toThrow()
    const cancel = playerToolDefs.find((d) => d.name === 'player_cancel_booking')!.inputSchema
    expect(() => cancel.parse({ bookingId: 'b', waiveFee: true })).toThrow()
  })

  it('maps every tool to an allowed read-only-safe command (no delete, payment, or account writes)', () => {
    const allowed = new Set([
      'bookings.mine',
      'availability.open',
      'bookings.bookTime',
      'bookings.create',
      'messages.threads',
      'messages.start',
      '',
      'messages.send',
      'payments.toPay',
      'bookings.cancel',
    ])
    for (const [tool, command] of Object.entries(PLAYER_TOOL_COMMANDS)) {
      expect(allowed.has(command), `${tool} -> ${command}`).toBe(true)
    }
    expect(Object.keys(PLAYER_TOOL_COMMANDS)).toHaveLength(10)
  })
})
