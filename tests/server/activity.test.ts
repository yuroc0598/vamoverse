import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'crypto'
import { db } from '@/server/db'
import { runCommand } from '@/server/commands/run'
import { completeSessions } from '@/server/modules/bookings/engine'
import { runEffects } from '@/server/modules/payments/settlement'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { flushActivity, pendingActivity } from '@/server/activity/sink'
import { recordEvent } from '@/server/activity/record'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, payCheckout, startSession } from '../helpers/factories'
import { as } from '../helpers/run'

interface Row { source: string; kind: string; name: string; user_id: string | null; session_id: string | null; request_id: string | null; duration_ms: number | null; ok: boolean | null; code: string | null; app_version: string | null; props: Record<string, unknown> }

const rows = async (): Promise<Row[]> => {
  await flushActivity()
  return db.query<Row>(`SELECT source, kind, name, user_id, session_id, request_id, duration_ms, ok, code, app_version, props FROM activity_log ORDER BY id`)
}
const events = async (userId?: string) => (await rows()).filter((r) => r.kind === 'event' && (!userId || r.user_id === userId))

const PREV_LOG_SINK = process.env.LOG_SINK
beforeAll(() => { process.env.LOG_SINK = 'table' })
afterAll(async () => {
  await flushActivity()
  if (PREV_LOG_SINK === undefined) delete process.env.LOG_SINK; else process.env.LOG_SINK = PREV_LOG_SINK
})
const fresh = async () => {
  await flushActivity()
  await resetDb()
}
beforeEach(fresh)
const clearLog = async () => {
  await flushActivity()
  await db.query('DELETE FROM activity_log')
}

const findable = async (name: string) => {
  const who = await makeUser(name)
  await as(who)('account.update', { findVisibility: 'everyone' })
  return who
}

describe('command rows', () => {
  it('writes one row per command with who, where from, how long, and the ids that tie it to the app', async () => {
    const maya = await makeUser('Maya Chen')
    await clearLog()
    const trace = { sessionId: randomUUID(), requestId: randomUUID(), actionId: randomUUID(), appVersion: 'ios/1.0 (iOS 26.1)' }
    await runCommand('account.me', {}, { actor: maya, client: 'app', ip: null, ...trace })
    const [row] = await rows()
    expect(row).toMatchObject({ source: 'ios', kind: 'command', name: 'account.me', user_id: maya.userId, session_id: trace.sessionId, request_id: trace.requestId, ok: true, app_version: trace.appVersion, props: { action: trace.actionId } })
    expect(row.duration_ms).toBeGreaterThanOrEqual(0)
  })

  it('keeps the error code, reason and field of a failed command, never the message or the input', async () => {
    const unverified = await makeUser('Sam Lee', { verified: false, onboard: false })
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach)
    await clearLog()
    await expect(as(unverified)('bookings.create', { sessionId })).rejects.toMatchObject({ details: { reason: 'phone_not_verified' } })
    await expect(as(coach)('messages.send', { threadId: 'cnv_x' } as never)).rejects.toMatchObject({ code: 'bad_request' })
    const [refused, invalid] = await rows()
    expect(refused).toMatchObject({ source: 'server', name: 'bookings.create', ok: false, code: 'forbidden', props: { reason: 'phone_not_verified', status: 403 } })
    expect(invalid).toMatchObject({ name: 'messages.send', ok: false, code: 'bad_request', props: { field: 'body', status: 400 } })
    expect(JSON.stringify(invalid)).not.toContain('cnv_x')
  })

  it('logs sign-in steps as bare command rows, with no input and no events', async () => {
    const anon = as(null)
    const started = await anon('auth.start', { phone: '(415) 555-0188' })
    await expect(anon('auth.verifyCode', { phone: started.phone, code: '111111' })).rejects.toBeTruthy()
    await anon('auth.verifyCode', { phone: started.phone, code: DEV_PHONE_CODE })
    const all = await rows()
    expect(all.map((r) => [r.name, r.ok])).toEqual([['auth.start', true], ['auth.verifyCode', false], ['auth.verifyCode', true]])
    expect(all.every((r) => r.kind === 'command' && r.user_id === null)).toBe(true)
    expect(all.filter((r) => r.ok).every((r) => Object.keys(r.props).length === 0)).toBe(true)
  })

  it('writes nothing when logging is off', async () => {
    process.env.LOG_SINK = 'off'
    try {
      await makeUser('Off Person')
      expect(pendingActivity()).toHaveLength(0)
    } finally {
      process.env.LOG_SINK = 'table'
    }
    expect(await rows()).toEqual([])
  })
})

describe('domain events', () => {
  it('book, open the card page and pay: each step is an event on the parent’s timeline', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['card'], cardTiming: 'at_booking', priceCents: 4000 })
    const maya = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await as(maya)('bookings.checkout', { bookingId: booked.booking.id })
    await payCheckout(booked.checkoutUrl)
    const mine = await events(maya.userId)
    expect(mine.map((e) => e.name)).toEqual(['signup.completed', 'booking.created', 'checkout.opened', 'payment.card_paid'])
    expect(mine[1].props).toMatchObject({ sessionId, bookingId: booked.booking.id, method: 'card' })
    expect(mine[3]).toMatchObject({ source: 'dev', props: { bookingId: booked.booking.id, purpose: 'booking', amountCents: 4000 } })
    const command = (await rows()).find((r) => r.kind === 'command' && r.name === 'bookings.create')!
    expect(mine[1].request_id).toBe(command.request_id)
  })

  it('a declined card after the lesson shows as a failed charge', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds } = await makeSeries(coach, { methods: ['card'], cardTiming: 'after_session', priceCents: 9000, kind: 'private', capacity: 1 })
    const maya = await makeUser('Maya Chen')
    const first = await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'card' })
    await payCheckout(first.checkoutUrl)
    await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
    await startSession(sessionIds[0], 72)
    await runEffects(db, await completeSessions(db))
    const failed = (await events(maya.userId)).find((e) => e.name === 'payment.charge_failed')
    expect(failed).toMatchObject({ ok: false, props: { bookingId: first.booking.id, amountCents: 9000 } })
  })

  it('Venmo sent, marked paid and undone are three payment events', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1`, [coach.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['venmo'], priceCents: 5000 })
    const ravi = await makeUser('Ravi Shah')
    const { booking } = await as(ravi)('bookings.create', { sessionId, method: 'venmo' })
    await as(ravi)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    await as(coach)('bookings.unmarkPaid', { bookingId: booking.id })
    const names = (await events()).map((e) => e.name)
    expect(names).toEqual(expect.arrayContaining(['payment.sent', 'payment.marked_paid', 'payment.unmarked']))
    expect((await events(ravi.userId)).find((e) => e.name === 'payment.sent')!.props).toMatchObject({ bookingId: booking.id, method: 'venmo' })
  })

  it('invite link, join, connect and chat each leave one event with ids only', async () => {
    const coach = await makeProvider('Alex Rivera')
    const code = await inviteCode(coach)
    const maya = await findable('Maya Lee')
    const dana = await findable('Dana Cruz')
    await as(maya)('clients.join', { code })
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId, note: 'Want to hit Saturday?' })
    const { threadId } = await as(dana)('connections.accept', { requestId })
    await as(maya)('messages.send', { threadId, body: 'See you at 9' })
    const byName = Object.fromEntries((await events()).map((e) => [e.name, e]))
    expect(byName['client.joined']).toMatchObject({ user_id: maya.userId })
    expect(byName['connection.requested']).toMatchObject({ user_id: maya.userId, props: { userId: dana.userId, withNote: true } })
    expect(byName['connection.accepted']).toMatchObject({ user_id: dana.userId, props: { requestId } })
    expect(byName['message.sent']).toMatchObject({ user_id: maya.userId, props: { threadId } })
  })
})

describe('forgetting people', () => {
  it('account.delete removes the person’s rows, their kids’ rows written by others, and their sessions', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Park')
    const session = randomUUID()
    await runCommand('family.addJunior', { displayName: 'Mia Park', birthDate: '2015-04-02', guardianConsent: true, level: { tier: 'green_ball' } },
      { actor: dave, client: 'app', ip: null, requestId: randomUUID(), sessionId: session })
    const added = (await events(dave.userId)).find((e) => e.name === 'junior.added')!
    const kidId = added.props.playerId as string
    expect(kidId).toMatch(/^ply_/)
    await db.query(`INSERT INTO activity_log (env, source, kind, name, session_id) VALUES ('test', 'ios', 'screen', 'find', $1)`, [session])
    recordEvent({ source: 'server', name: 'progress.level_set', userId: coach.userId, props: { playerId: kidId } })
    recordEvent({ source: 'server', name: 'invite.sent', userId: coach.userId, props: { playerIds: [kidId, 'ply_other'] } })
    await flushActivity()
    await as(dave)('account.delete', { confirm: 'DELETE' })
    const left = await rows()
    expect(left.some((r) => r.user_id === dave.userId || r.session_id === session)).toBe(false)
    expect(left.some((r) => JSON.stringify(r.props).includes(kidId))).toBe(false)
    expect(left.filter((r) => r.name.startsWith('account.')).map((r) => [r.name, r.user_id])).toEqual([['account.delete', null], ['account.deleted', null]])
    expect(left.some((r) => r.user_id === coach.userId)).toBe(true)
  })

  it('family.removeJunior removes that kid’s rows only', async () => {
    const dave = await makeUser('Dave Park')
    const leo = await as(dave)('family.addJunior', { displayName: 'Leo Park', birthDate: '2014-01-05', guardianConsent: true, level: { tier: 'green_ball' } })
    const mia = await as(dave)('family.addJunior', { displayName: 'Mia Park', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('family.removeJunior', { playerId: leo.id })
    const left = await rows()
    expect(left.some((r) => JSON.stringify(r.props).includes(leo.id))).toBe(false)
    expect(left.some((r) => r.props.playerId === mia.id)).toBe(true)
    expect(left.some((r) => r.user_id === dave.userId)).toBe(true)
  })
  it('forgets every row that names the person or their kid, under any key, even a batch that was already on its way', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await findable('Dave Park')
    const dana = await findable('Dana Cruz')
    const kid = await as(dave)('family.addJunior', { displayName: 'Mia Park', birthDate: '2015-04-02', guardianConsent: true, level: { tier: 'green_ball' } })
    recordEvent({ source: 'server', name: 'booking.waitlisted', userId: coach.userId, props: { waitlistPlayerIds: [kid.id], sessionId: 'ses_1' } })
    recordEvent({ source: 'server', name: 'booking.requested', userId: coach.userId, props: { requestPlayerIds: ['ply_other', kid.id] } })
    await as(dana)('connections.request', { userId: dave.userId, note: 'Hit Saturday?' })
    await flushActivity()
    recordEvent({ source: 'server', name: 'progress.level_set', userId: coach.userId, props: { playerId: kid.id } })
    const inFlight = flushActivity()
    await as(dave)('account.delete', { confirm: 'DELETE' })
    await inFlight
    const left = await rows()
    expect(left.filter((r) => JSON.stringify(r.props).includes(dave.userId) || JSON.stringify(r.props).includes(kid.id))).toEqual([])
    expect(left.some((r) => r.name === 'connection.requested')).toBe(false)
    expect(left.some((r) => r.user_id === dana.userId)).toBe(true)
  })

  it('a failed clean-up never changes the answer to account.delete', async () => {
    const dave = await makeUser('Dave Park')
    await flushActivity()
    await db.query('ALTER TABLE activity_log RENAME TO activity_log_away')
    try {
      await expect(as(dave)('account.delete', { confirm: 'DELETE' })).resolves.toEqual({ deleted: true })
    } finally {
      await db.query('ALTER TABLE activity_log_away RENAME TO activity_log')
    }
    expect(await db.query(`SELECT display_name FROM users WHERE id = $1`, [dave.userId])).toEqual([{ display_name: 'Deleted user' }])
  })
})
