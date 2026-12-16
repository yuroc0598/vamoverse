import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { inviteCode, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import type { ProviderActor } from '@/server/commands/define'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

async function camp(capacity: number, audience: 'juniors' | 'adults' = 'juniors') {
  const c: ProviderActor = await makeProvider('Alex Rivera')
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const detail = await as(c)('events.create', {
    title: 'Junior Camp', audience, methods: ['venmo'], capacity,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
  } as never)
  const eventId = detail.event.id as string
  await as(c)('events.publish', { eventId })
  const optionId = (await as(c)('events.get', { eventId })).options[0].id as string
  return { c, eventId, optionId }
}

describe('event phone invites (6.6 E13)', () => {
  it('texts a new number, holds no seat until join, and converts on join', async () => {
    const { c, eventId, optionId } = await camp(2)
    const jo = await makeUser('Jo Park')
    await as(jo)('family.addJunior', {
      displayName: 'Jay Park', birthDate: `${new Date().getUTCFullYear() - 10}-06-01`,
      guardianConsent: true, level: { tier: 'green_ball' },
    })
    const [u] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [jo.userId])
    const sent = await as(c)('events.inviteByPhone', { eventId, optionId, phone: u.phone, name: 'Jo' })
    expect(sent).toMatchObject({ ok: true, registrationId: null })
    expect(sent.inviteId).toBeTruthy()
    const [queued] = await db.query<{ phone: string }>(`SELECT phone FROM invite_text_queue WHERE provider_id = $1`, [c.providerId])
    expect(queued.phone).toBe(u.phone)
    // No registration row and no seat held.
    expect(await db.query(`SELECT id FROM event_registrations WHERE event_id = $1`, [eventId])).toEqual([])
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(2)
    // Duplicate phone is idempotent.
    const again = await as(c)('events.inviteByPhone', { eventId, optionId, phone: u.phone, name: 'Jo' })
    expect(again).toMatchObject({ ok: true, inviteId: sent.inviteId, registrationId: null })
    // Join converts to an invited registration.
    const joined = await as(jo)('clients.join', { code: await inviteCode(c) })
    expect(joined).toMatchObject({ invitedEvents: 1 })
    const rows = await as(c)('events.registrations', { eventId }) as unknown as { status: string; playerName: string }[]
    expect(rows).toMatchObject([{ status: 'invited', playerName: 'Jay Park' }])
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(1)
    const rej = await as(jo)('clients.join', { code: await inviteCode(c) })
    expect(rej).toMatchObject({ invitedEvents: 0 })
  })

  it('normalizes to E164', async () => {
    const { c, eventId, optionId } = await camp(2)
    const sent = await as(c)('events.inviteByPhone', { eventId, optionId, phone: '(415) 555-0100' })
    const [row] = await db.query<{ phone: string }>(`SELECT phone FROM client_invites WHERE id = $1`, [sent.inviteId])
    expect(row.phone).toBe('+14155550100')
  })

  it('an existing connected player by phone joins as an invited registration directly', async () => {
    const { c, eventId, optionId } = await camp(4, 'adults')
    const sam = await makeUser('Sam Lee')
    const { requestId } = await as(sam)('connections.request', { userId: c.userId, note: 'Hi' })
    await as(c)('connections.accept', { requestId })
    const [u] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [sam.userId])
    const direct = await as(c)('events.inviteByPhone', { eventId, optionId, phone: u.phone })
    expect(direct).toMatchObject({ ok: true, inviteId: null })
    expect(direct.registrationId).toBeTruthy()
    const rows = await as(c)('events.registrations', { eventId }) as unknown as { status: string; playerName: string }[]
    expect(rows).toMatchObject([{ status: 'invited', playerName: 'Sam Lee' }])
  })

  it('a parent phone with one junior invites the junior', async () => {
    const { c, eventId, optionId } = await camp(4)
    const parent = await makeUser('Kim Parent')
    const kid = await as(parent)('family.addJunior', {
      displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 11}-04-01`,
      guardianConsent: true, level: { tier: 'green_ball' },
    })
    const { requestId } = await as(parent as never)('connections.request', { userId: c.userId, note: 'Hi' })
    await as(c)('connections.accept', { requestId })
    const [u] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [parent.userId])
    const direct = await as(c)('events.inviteByPhone', { eventId, optionId, phone: u.phone })
    expect(direct).toMatchObject({ ok: true, inviteId: null })
    expect(direct.registrationId).toBeTruthy()
    const [reg] = await db.query<{ playerId: string; status: string }>(`SELECT player_id AS "playerId", status FROM event_registrations WHERE id = $1`, [direct.registrationId])
    expect(reg).toMatchObject({ playerId: kid!.id, status: 'invited' })
  })

  it('cancelInvite by inviteId stops a pending phone invite before join', async () => {
    const { c, eventId, optionId } = await camp(2)
    const jo = await makeUser('Jo Park')
    const [u] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [jo.userId])
    const sent = await as(c)('events.inviteByPhone', { eventId, optionId, phone: u.phone })
    const cancelled = await as(c)('events.cancelInvite', { inviteId: sent.inviteId! })
    expect(cancelled.message).toBe('Invite cancelled.')
    expect(await db.query(`SELECT invite_id FROM event_phone_invites WHERE invite_id = $1`, [sent.inviteId])).toEqual([])
    const joined = await as(jo)('clients.join', { code: await inviteCode(c) })
    expect(joined).toMatchObject({ invitedEvents: 0 })
    expect(await db.query(`SELECT id FROM event_registrations WHERE event_id = $1`, [eventId])).toEqual([])
  })

  it('a full option converts the join to the waitlist', async () => {
    const { c, eventId, optionId } = await camp(1)
    const sam = await makeUser('Sam Lee')
    const kid = await as(sam)('family.addJunior', {
      displayName: 'Mia Lee', birthDate: `${new Date().getUTCFullYear() - 10}-05-01`,
      guardianConsent: true, level: { tier: 'green_ball' },
    })
    await as(sam)('events.register', { eventId, optionId, playerId: kid!.id, photoConsent: true, method: 'venmo' } as never)
    expect((await as(c)('events.get', { eventId })).options[0].seatsLeft).toBe(0)
    const jo = await makeUser('Jo Park')
    await as(jo)('family.addJunior', {
      displayName: 'Jay Park', birthDate: `${new Date().getUTCFullYear() - 10}-06-01`,
      guardianConsent: true, level: { tier: 'green_ball' },
    })
    const [u] = await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [jo.userId])
    await as(c)('events.inviteByPhone', { eventId, optionId, phone: u.phone })
    const joined = await as(jo)('clients.join', { code: await inviteCode(c) })
    expect(joined).toMatchObject({ invitedEvents: 1 })
    const [reg] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE event_id = $1 AND player_name = 'Jay Park'`, [eventId])
    expect(reg.status).toBe('waitlisted')
  })
})
