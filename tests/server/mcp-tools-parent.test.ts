import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { verifyToken, type VerifiedToken } from '@/server/mcp/auth'
import { oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { dropOAuthAuthCache } from '@/server/mcp/oauth/instance'
import { mintOAuthToken } from './mcp-oauth-mint'
import { signDraft } from '@/server/mcp/drafts'
import { PARENT_TOOL_COMMANDS, parentHandlers, parentToolDefs } from '@/server/mcp/tools/parent'
import type { ProviderActor } from '@/server/commands/define'
import { daysFromToday, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(async () => { dropOAuthAuthCache(); await resetDb() })

const SECRET = 'test-secret-tools-b-parent'
const ctx = () => ({ db, draftSecret: SECRET })

async function verifiedAs(userId: string, scopes: string[] = ['read', 'write'], roles: string[] = ['parent']): Promise<VerifiedToken> {
  const actor = await loadActor(db, userId)
  const { token } = await mintOAuthToken(actor!, scopes.join(' '), { name: 'Claude', roles, scopes })
  return (await verifyToken(db, token, oauthTokenSource(db)))!
}

const auditRows = (userId: string) =>
  db.query<{ tool: string; status: string; reason: string | null }>(
    `SELECT tool, status, error_reason AS reason FROM assistant_audit_log WHERE user_id = $1 AND tool != 'oauth' ORDER BY created_at`,
    [userId],
  )

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const at = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()
const KID_BIRTH = `${new Date().getUTCFullYear() - 9}-03-01`

async function guardianWithKid(name = 'Dave') {
  const guardian = await makeUser(name)
  const kidId = (await as(guardian)('family.addJunior', {
    displayName: 'Noah Kim',
    birthDate: KID_BIRTH,
    guardianConsent: true,
    level: { tier: 'green_ball' },
  }))!.id as string
  return { guardian, kidId }
}

async function juniorGroup(coach: ProviderActor) {
  await verifySafety(coach)
  const { sessionIds } = await makeSeries(coach, { audience: 'all' })
  return sessionIds[0]
}

async function coachWithSlots() {
  const c = await makeProvider('Coach Alex', { coaching: true, hitting: true })
  await connectPayouts(c)
  await verifySafety(c)
  await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, hitting_minutes = 60, rate_hitting_cents = 5000, timezone = $2, gap_minutes = 0 WHERE id = $1`, [c.providerId, LA])
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  await as(c)('courts.save', { name: 'Acorn Park' })
  const r = await as(c)('availability.days', { from: D, to: D, role: 'private' })
  await as(c)('availability.add', { role: 'private', date: D, startsAt: at(D, '09:00'), endsAt: at(D, '13:00'), recurrence: 'once', court: { mode: 'default' }, revision: r.revision } as never)
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug
  return { c, slug }
}

describe('parent_children', () => {
  it('lists the juniors a parent manages without leaking other ids', async () => {
    const { guardian, kidId } = await guardianWithKid()
    const v = await verifiedAs(guardian.userId)
    const out = (await parentHandlers.parent_children(v, {}, ctx())) as {
      children: Record<string, unknown>[]
    }
    const kid = out.children.find((c) => c.playerId === kidId)!
    expect(kid).toMatchObject({ displayName: 'Noah Kim', junior: true, ageBand: '8-9' })
    for (const row of out.children) {
      expect(row).not.toHaveProperty('userId')
      expect(row).not.toHaveProperty('guardianUserId')
      expect(row).not.toHaveProperty('guardian_user_id')
    }
  })

  it('refuses a caller without the parent role with 403 wrong_role', async () => {
    const maya = await makeUser('Maya')
    const v = await verifiedAs(maya.userId, ['read', 'write'], ['player'])
    await expect(parentHandlers.parent_children(v, {}, ctx())).rejects.toMatchObject({
      details: { reason: 'wrong_role' },
    })
    const [row] = await auditRows(maya.userId)
    expect(row).toMatchObject({ tool: 'parent_children', status: 'denied', reason: 'wrong_role' })
  })
})

describe('parent booking tools', () => {
  it('books a session and an open slot for a managed child, then cancels', async () => {
    const coach = await makeProvider('Coach Alex')
    const sessionId = await juniorGroup(coach)
    const { guardian, kidId } = await guardianWithKid()
    const v = await verifiedAs(guardian.userId)
    const booked = (await parentHandlers.parent_book_for_child(v, { playerId: kidId, sessionId, useCredit: false }, ctx())) as {
      booking: { id: string }
    }
    expect(booked.booking.id).toBeTruthy()
    const mine = (await parentHandlers.parent_child_lessons(v, { scope: 'upcoming' }, ctx())) as {
      id: string
    }[]
    expect(mine.map((b) => b.id)).toContain(booked.booking.id)
    const cancelled = (await parentHandlers.parent_cancel_for_child(v, { bookingId: booked.booking.id }, ctx())) as {
      summary: string
    }
    expect(cancelled.summary).toBeTruthy()

    const { slug } = await coachWithSlots()
    const open = await as(guardian)('availability.open', { slug, role: 'private', from: D, days: 1 } as never) as {
      days: { slots: { slotToken: string; startsAt: string }[] }[]
    }
    // slot booking uses the slotted coach, whose players must be booked through the tool
    const slot = open.days[0].slots.find((s) => s.startsAt === at(D, '10:00'))!
    const bySlot = (await parentHandlers.parent_book_for_child(
      v,
      { playerId: kidId, slotToken: slot.slotToken, method: 'venmo', useCredit: false },
      ctx(),
    )) as { booking: { id: string } }
    expect(bySlot.booking.id).toBeTruthy()
  })

  it('refuses a write tool on a read-only grant with 403 insufficient_scope', async () => {
    const coach = await makeProvider('Coach Alex')
    const sessionId = await juniorGroup(coach)
    const { guardian, kidId } = await guardianWithKid()
    const v = await verifiedAs(guardian.userId, ['read'], ['parent'])
    await expect(parentHandlers.parent_book_for_child(v, { playerId: kidId, sessionId, useCredit: false }, ctx())).rejects.toMatchObject({
      details: { reason: 'insufficient_scope' },
    })
  })

  it('refuses a child the parent does not manage with 403 not_your_child', async () => {
    const coach = await makeProvider('Coach Alex')
    const sessionId = await juniorGroup(coach)
    const { kidId } = await guardianWithKid('Dave')
    const other = await guardianWithKid('Erin')
    const v = await verifiedAs(other.guardian.userId)
    await expect(
      parentHandlers.parent_book_for_child(v, { playerId: kidId, sessionId, useCredit: false }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'not_your_child' } })
    const [row] = await auditRows(other.guardian.userId)
    expect(row).toMatchObject({ tool: 'parent_book_for_child', status: 'denied', reason: 'not_your_child' })

    // cancelling the other family's booking refuses the same way
    const hank = await guardianWithKid('Hank')
    const hankBooking = await as(hank.guardian)('bookings.create', { sessionId, playerIds: [hank.kidId] })
    await expect(
      parentHandlers.parent_cancel_for_child(v, { bookingId: hankBooking.booking.id }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'not_your_child' } })
  })

  it('rejects booking with both or neither target, and waiveFee, at the schema layer', () => {
    const book = parentToolDefs.find((d) => d.name === 'parent_book_for_child')!.inputSchema
    expect(() => book.parse({ playerId: 'p', sessionId: 's', slotToken: 't'.repeat(20) })).toThrow()
    expect(() => book.parse({ playerId: 'p' })).toThrow()
    const cancel = parentToolDefs.find((d) => d.name === 'parent_cancel_for_child')!.inputSchema
    expect(() => cancel.parse({ bookingId: 'b', waiveFee: true })).toThrow()
  })
})

describe('parent messaging and balance tools', () => {
  async function connectedFamily() {
    const coach = await makeProvider('Coach Alex')
    const sessionId = await juniorGroup(coach)
    const { guardian, kidId } = await guardianWithKid()
    await as(guardian)('bookings.create', { sessionId, playerIds: [kidId] })
    return { coach, guardian, v: await verifiedAs(guardian.userId) }
  }

  it('threads, starts, drafts and sends with sent_via marker and no body marker', async () => {
    const { coach, v } = await connectedFamily()
    const threads = (await parentHandlers.parent_coach_threads(v, {}, ctx())) as unknown[]
    expect(Array.isArray(threads)).toBe(true)
    const started = (await parentHandlers.parent_message_start(v, { providerId: coach.providerId }, ctx())) as {
      threadId: string
    }
    expect(started.threadId).toBeTruthy()
    const draft = await parentHandlers.parent_message_draft(v, { threadId: started.threadId, body: 'Noah is sick today' }, ctx())
    const sent = await parentHandlers.parent_message_send(
      v,
      { threadId: started.threadId, body: 'Noah is sick today', draftToken: draft.draftToken },
      ctx(),
    )
    expect(sent.messageId).toBeTruthy()
    const [row] = await db.query<{ body: string; sentVia: string }>(
      `SELECT body, sent_via AS "sentVia" FROM messages WHERE id = $1`,
      [sent.messageId],
    )
    expect(row.sentVia).toBe('mcp:Claude')
    expect(row.body).toBe('Noah is sick today')
    const balance = await parentHandlers.parent_balance(v, {}, ctx())
    expect(balance).toBeDefined()
  })

  it('refuses mismatched and expired drafts', async () => {
    const { coach, v } = await connectedFamily()
    const { threadId } = (await parentHandlers.parent_message_start(v, { providerId: coach.providerId }, ctx())) as {
      threadId: string
    }
    const draft = await parentHandlers.parent_message_draft(v, { threadId, body: 'hello' }, ctx())
    await expect(
      parentHandlers.parent_message_send(v, { threadId, body: 'hello?', draftToken: draft.draftToken }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'draft_required' } })
    const expired = signDraft(SECRET, { threadId, userId: v.userId, body: 'hello' }, -1)
    await expect(
      parentHandlers.parent_message_send(v, { threadId, body: 'hello', draftToken: expired }, ctx()),
    ).rejects.toMatchObject({ details: { reason: 'draft_expired' } })
  })
})

describe('parent tool registry', () => {
  it('maps every tool to an allowed command (no delete, payment, or account writes)', () => {
    const allowed = new Set([
      'family.list',
      'bookings.mine',
      'bookings.bookTime|bookings.create',
      'bookings.cancel',
      'messages.threads',
      'messages.start',
      '',
      'messages.send',
      'payments.toPay',
    ])
    for (const [tool, command] of Object.entries(PARENT_TOOL_COMMANDS)) {
      expect(allowed.has(command), `${tool} -> ${command}`).toBe(true)
    }
    expect(Object.keys(PARENT_TOOL_COMMANDS)).toHaveLength(9)
  })
})
