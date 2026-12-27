import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const errJson = async (p: Promise<unknown>) => {
  try {
    await p
    return 'NO-ERROR'
  } catch (e) {
    const a = e as { status?: number; code?: string; message?: string; details?: unknown }
    return JSON.stringify({ status: a.status, code: a.code, message: a.message, details: a.details })
  }
}

async function camp() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods: ['cash'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(21), endDate: daysFromToday(23), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
  return { coach, eventId: made.event.id, optionId }
}

async function family(name: string, kid: string) {
  const u = await makeUser(name)
  const playerId = (await as(u)('family.addJunior', { displayName: kid, birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { u, playerId }
}

const CANT_BOOK = JSON.stringify({ status: 403, code: 'forbidden', message: 'You can’t book Alex Rivera.', details: { reason: 'blocked_pair' } })

describe('events.register refuses blocked families with the booking toast', () => {
  it('open family registers; provider/user-blocked families get byte-identical 403s', async () => {
    const { coach, eventId, optionId } = await camp()
    const reg = (u: unknown, playerId: string) =>
      errJson(as(u as never)('events.register', { eventId, photoConsent: true, method: 'cash', entries: [{ playerId, optionId }] }))
    const open = await family('Open Owen', 'Owen Owen')
    expect(await reg(open.u, open.playerId)).toBe('NO-ERROR')
    const prov = await family('Blocked Bob', 'Bob Bob')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, prov.u.userId])
    expect(await reg(prov.u, prov.playerId)).toBe(CANT_BOOK)
    const ub1 = await family('Ursula U', 'Uma U')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [ub1.u.userId, coach.userId])
    expect(await reg(ub1.u, ub1.playerId)).toBe(CANT_BOOK)
    const ub2 = await family('Victor V', 'Vera V')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [coach.userId, ub2.u.userId])
    expect(await reg(ub2.u, ub2.playerId)).toBe(CANT_BOOK)
  })

  it('reported family (pairwise block) gets the identical 403', async () => {
    const { coach, eventId, optionId } = await camp()
    const rep = await family('Rita R', 'Rae R')
    await as(rep.u)('clients.join', { code: await inviteCode(coach) })
    const t = await as(rep.u)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    await as(rep.u)('messages.send', { threadId: t.threadId, body: 'hi' })
    const ev = await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 LIMIT 1`, [t.threadId, rep.u.userId])
    await as(coach)('messages.report', { threadId: t.threadId, reason: 'spam', evidenceMessageIds: ev.map((r) => r.id) })
    expect(await errJson(as(rep.u as never)('events.register', { eventId, photoConsent: true, method: 'cash', entries: [{ playerId: rep.playerId, optionId }] }))).toBe(CANT_BOOK)
  })

  it('blocked families get the identical 403 with the report flag off', async () => {
    vi.stubEnv('VAMO_REPORT_V3', '0')
    const { coach, eventId, optionId } = await camp()
    const reg = (u: unknown, playerId: string) =>
      errJson(as(u as never)('events.register', { eventId, photoConsent: true, method: 'cash', entries: [{ playerId, optionId }] }))
    const prov = await family('Blocked Bob', 'Bob Bob')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, prov.u.userId])
    expect(await reg(prov.u, prov.playerId)).toBe(CANT_BOOK)
    const ub = await family('Ursula U', 'Uma U')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [ub.u.userId, coach.userId])
    expect(await reg(ub.u, ub.playerId)).toBe(CANT_BOOK)
    const open = await family('Open Owen', 'Owen Owen')
    expect(await reg(open.u, open.playerId)).toBe('NO-ERROR')
  })
})
