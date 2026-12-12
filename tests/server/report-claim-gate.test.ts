import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser, verifySafety, verifyMobile, inviteCode } from '../helpers/factories'
import { deliverWaitingLessons, holdForPhone } from '@/server/modules/schedule/phone-invites'
import { deliverWaitingEvents, holdEventPhoneInvite } from '@/server/modules/events/registrations'
import { daysFromToday } from '@/lib/time'
import type { ProviderActor } from '@/server/commands/define'

// 6.7 claim-time pair gates: unmatched-number phone invites can predate a
// report+block, so delivery (claim) re-checks the pair. Plain joins stay 2xx.

beforeEach(async () => {
  delete process.env.VAMO_REPORT_V3 // default ON
  await resetDb()
})
afterEach(() => { vi.unstubAllEnvs() })

async function camp(c: ProviderActor, capacity: number) {
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const detail = await as(c)('events.create', {
    title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
  } as never)
  await as(c)('events.publish', { eventId: detail.event.id })
  const optionId = (await as(c)('events.get', { eventId: detail.event.id })).options[0].id
  return { eventId: detail.event.id as string, optionId: optionId as string }
}

describe('report pair gate honors provider_blocks', () => {
  it('bookings.invite refuses blocked_pair for a report pair held only by a business block', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const kid = (await as(dave)('family.addJunior', {
      displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`,
      guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
    await as(dave)('bookings.create', { sessionId, playerIds: [kid] })
    const threadId = ((await as(coach)('messages.start', { playerId: kid })) as unknown as { threadId: string }).threadId
    await as(coach)('messages.send', { threadId, body: 'See you Thursday' })
    const ev = (await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1`,
      [threadId, coach.userId])).map((r) => r.id)
    await as(dave)('messages.report', { threadId, reason: 'spam', evidenceMessageIds: ev })
    // Reporter unblocks: user row gone, report stays.
    await as(dave)('messages.unblock', { threadId })
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    // Coach business-blocks instead: the report gate still refuses neutrally.
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, dave.userId])
    await expect(as(coach)('bookings.invite', { sessionId, playerId: kid })).rejects
      .toMatchObject({ details: expect.objectContaining({ reason: 'blocked_pair' }) })
    expect(await db.query(`SELECT 1 FROM bookings WHERE player_id = $1 AND status = 'invited'`, [kid])).toEqual([])
  })
})

describe('claim-time pair gates', () => {
  it('waiting lessons never deliver to a pair-blocked joiner; unblocked joins deliver', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    void sessionId
    const phone = '+14155550177'
    const blocked = await makeUser('Blocked Bea')
    await verifyMobile(blocked, phone)
    await as(blocked)('clients.join', { code: await inviteCode(coach) })
    // Report AFTER the unmatched-number hold exists (hold predates the block).
    const holdId = (await tx(async (t) => holdForPhone(t, coach.providerId, offering.id, phone, 'Bea', false))).inviteId
    const threadId = ((await as(coach)('messages.start', { playerId: blocked.playerId })) as unknown as { threadId: string }).threadId
    await as(coach)('messages.send', { threadId, body: 'Hi Bea' })
    const ev = (await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1`,
      [threadId, coach.userId])).map((r) => r.id)
    await as(blocked)('messages.report', { threadId, reason: 'spam', evidenceMessageIds: ev })
    const n = await tx(async (t) => deliverWaitingLessons(t, coach.providerId, blocked.userId, [holdId]))
    expect(n).toBe(0)
    expect(await db.query(`SELECT 1 FROM bookings WHERE booked_by_user_id = $1`, [blocked.userId])).toEqual([])

    // Control: same shape, no block → delivers (separate offering: one
    // phone hold per offering).
    const plain = await makeUser('Plain Pam')
    await verifyMobile(plain, '+14155550178')
    await as(plain)('clients.join', { code: await inviteCode(coach) })
    const { offering: offering2 } = await makeSeries(coach, { capacity: 4 })
    const hold2 = (await tx(async (t) => holdForPhone(t, coach.providerId, offering2.id, '+14155550178', 'Pam', false))).inviteId
    const m = await tx(async (t) => deliverWaitingLessons(t, coach.providerId, plain.userId, [hold2]))
    expect(m).toBeGreaterThan(0)
  })

  it('waiting events never deliver to a pair-blocked joiner', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const { eventId, optionId } = await camp(coach, 4)
    const parent = await makeUser('Eve Parent')
    const phone = '+14155550179'
    await verifyMobile(parent, phone)
    const kid = (await as(parent)('family.addJunior', {
      displayName: 'Eddie Kid', birthDate: `${new Date().getUTCFullYear() - 11}-04-01`,
      guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    void kid
    const { inviteId } = await tx(async (t) => holdEventPhoneInvite(t, coach.providerId, eventId, optionId, phone, 'Eddie'))
    // Plain person block (either direction trips the claim gate).
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [parent.userId, coach.userId])
    const n = await tx(async (t) => deliverWaitingEvents(t, coach.providerId, parent.userId, [inviteId]))
    expect(n).toBe(0)
    expect(await db.query(`SELECT 1 FROM event_registrations WHERE booked_by_user_id = $1`, [parent.userId])).toEqual([])
  })
})

describe('claim refusal is neutral and identical across block kinds', () => {
  it('provider block and pair block return byte-equal bodies on clients.join', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    const code = await inviteCode(coach)
    const body = (p: Promise<unknown>) => p.then(
      () => 'joined-ok',
      (e: { status?: number; code?: string; message?: string; details?: unknown }) =>
        `${e.status}:${e.code}:${e.message}:${JSON.stringify(e.details)}`)
    const a = await makeUser('Ava Blocked')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, a.userId])
    const pBlock = await body(as(a)('clients.join', { code }))
    const b = await makeUser('Ben Blocked')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [b.userId, coach.userId])
    const uBlock = await body(as(b)('clients.join', { code }))
    expect(pBlock).toContain('blocked_pair')
    expect(uBlock).toBe(pBlock)
    expect(pBlock).not.toMatch(/Alex Rivera|taking bookings|you blocked|report/i)
  })
})

describe('thread banner is neutral and identical across block kinds', () => {
  it('messages.read cantSend matches for provider block and user block', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = await as(maya)('messages.start', { providerId: coach.providerId })
    const cant = async () => ((await as(maya)('messages.read', { threadId })).thread as { cantSend: string }).cantSend
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    const pBlock = await cant()
    await db.query(`DELETE FROM provider_blocks`)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [coach.userId, maya.userId])
    const uBlock = await cant()
    expect(pBlock).toBe('You can’t message Alex Rivera.')
    expect(uBlock).toBe(pBlock)
  })
})

describe('attach-on-publish flush', () => {
  it('draft join delivers 0, publish attaches exactly 1 invited row', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 4,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
    } as never)
    const eventId = detail.event.id as string
    const parent = await makeUser('Casey Parent')
    await verifyMobile(parent, '+14155550180')
    const kid = (await as(parent)('family.addJunior', {
      displayName: 'Jo Kim', birthDate: `${new Date().getUTCFullYear() - 10}-04-01`,
      guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    const optionId = (await as(coach)('events.get', { eventId })).options[0].id as string
    await tx(async (t) => holdEventPhoneInvite(t, coach.providerId, eventId, optionId, '+14155550180', 'Jo'))
    const joined = await as(parent)('clients.join', { code: await inviteCode(coach) })
    expect(joined).toMatchObject({ invitedEvents: 0 })
    expect(await db.query(`SELECT 1 FROM event_registrations WHERE player_id = $1`, [kid])).toEqual([])
    await as(coach)('events.publish', { eventId })
    const regs = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE player_id = $1`, [kid])
    expect(regs).toEqual([{ status: 'invited' }])
    // Re-publish refuses (already published): still exactly 1 row.
    await expect(as(coach)('events.publish', { eventId })).rejects.toMatchObject({ details: { reason: 'not_allowed' } })
    expect(await db.query(`SELECT status FROM event_registrations WHERE player_id = $1`, [kid])).toEqual([{ status: 'invited' }])
  })

  it('blocked-at-publish delivers 0 rows, silently', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 4,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
    } as never)
    const eventId = detail.event.id as string
    const parent = await makeUser('Casey Parent')
    await verifyMobile(parent, '+14155550181')
    const kid = (await as(parent)('family.addJunior', {
      displayName: 'Jo Kim', birthDate: `${new Date().getUTCFullYear() - 10}-04-01`,
      guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    const optionId = (await as(coach)('events.get', { eventId })).options[0].id as string
    await tx(async (t) => holdEventPhoneInvite(t, coach.providerId, eventId, optionId, '+14155550181', 'Jo'))
    await as(parent)('clients.join', { code: await inviteCode(coach), playerId: kid })
    const threadId = ((await as(coach)('messages.start', { playerId: kid })) as unknown as { threadId: string }).threadId
    await as(coach)('messages.send', { threadId, body: 'Hi Jo' })
    const ev = (await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1`,
      [threadId, coach.userId])).map((r) => r.id)
    await as(parent)('messages.report', { threadId, reason: 'spam', evidenceMessageIds: ev })
    await as(coach)('events.publish', { eventId })
    expect(await db.query(`SELECT 1 FROM event_registrations WHERE player_id = $1`, [kid])).toEqual([])
  })
})

describe('old-client claim payloads stay 2xx for unblocked pairs', () => {
  it('clients.join with code only (6.5 shape) joins + delivers', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await makeSeries(coach, { capacity: 4 })
    const dave = await makeUser('Dave Kim')
    const res = await as(dave)('clients.join', { code: await inviteCode(coach) })
    expect(res).toMatchObject({ providerName: 'Alex Rivera' })
  })

  it('bookings.create without requestId (6.5 shape) books', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const kid = (await as(dave)('family.addJunior', {
      displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`,
      guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
    await as(dave)('bookings.create', { sessionId, playerIds: [kid] })
    expect(await db.query(`SELECT status FROM bookings WHERE player_id = $1`, [kid])).not.toEqual([])
  })
})
