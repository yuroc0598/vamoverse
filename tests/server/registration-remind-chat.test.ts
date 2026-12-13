import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const startDate = daysFromToday(10)
  const made = await as(coach)('events.create', {
    title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
  const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-remind-chat', entries: [{ playerId: mia, optionId }] })
  return { coach, dave, registrationId: signed.registrations[0].id }
}

const withThread = async (w: Awaited<ReturnType<typeof world>>) => (await as(w.dave)('messages.start', { providerId: w.coach.providerId })).threadId
const lines = (threadId: string) => db.query<{ audience: string; body: string; recipient: string | null; subjectType: string; subjectId: string }>(
  `SELECT audience, body, recipient_user_id AS recipient, subject_type AS "subjectType", subject_id AS "subjectId" FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY audience`, [threadId])
const counts = async () => ({
  reminders: Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM payment_reminders`))[0].n),
  notices: Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM notifications WHERE kind = 'payment.reminder'`))[0].n),
  updates: Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM messages WHERE kind = 'update'`))[0].n),
  threads: Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM conversations WHERE kind = 'direct'`))[0].n),
})
const seen = async (who: Actor, threadId: string) => (await as(who)('messages.read', { threadId })).messages.filter((m) => m.update)
const pendingRow = async (who: Actor) => (await as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending[0]

describe('a camp registration Remind in the existing direct chat', () => {
  it('one accepted reminder: one existing notice, one line per side with View payment to Money, no child name, and a Reminded indicator without a second Remind', async () => {
    const w = await world()
    const threadId = await withThread(w)
    expect((await pendingRow(w.coach)).remindedText).toBeNull()
    expect((await pendingRow(w.coach)).actions.map((a) => a.key)).toEqual(['gotIt', 'remind'])
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    expect(await counts()).toEqual({ reminders: 1, notices: 1, updates: 2, threads: 1 })
    expect(await lines(threadId)).toEqual([
      { audience: 'coach', body: 'You reminded Dave to pay $240 for Junior Camp.', recipient: w.coach.userId, subjectType: 'registration', subjectId: w.registrationId },
      { audience: 'others', body: 'Alex reminded you to pay $240 for Junior Camp.', recipient: w.dave.userId, subjectType: 'registration', subjectId: w.registrationId },
    ])
    const action = { label: 'View payment', path: '/money' }
    const coachSees = await seen(w.coach, threadId)
    const daveSees = await seen(w.dave, threadId)
    expect(coachSees).toHaveLength(1)
    expect(daveSees).toHaveLength(1)
    expect(coachSees[0]).toMatchObject({ body: 'You reminded Dave to pay $240 for Junior Camp.', update: { kind: 'payment_remind', action } })
    expect(daveSees[0]).toMatchObject({ body: 'Alex reminded you to pay $240 for Junior Camp.', update: { kind: 'payment_remind', action } })
    expect(JSON.stringify([coachSees, daveSees])).not.toContain('Mia')
    const row = await pendingRow(w.coach)
    expect(row.remindedText).toMatch(/^Reminded /)
    expect(row.actions.map((a) => a.key)).toEqual(['gotIt'])
    expect((await pendingRow(w.dave)).remindedText).toBeNull()
  })

  it('a cooldown retry changes nothing; the next accepted reminder after the window adds its own single line', async () => {
    const w = await world()
    const threadId = await withThread(w)
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    const before = await counts()
    await expect(as(w.coach)('money.remind', { registrationId: w.registrationId })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
    expect(await counts()).toEqual(before)
    await db.query(`UPDATE payment_reminders SET sent_at = sent_at - interval '25 hours'`)
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    expect(await counts()).toEqual({ reminders: 2, notices: 2, updates: 4, threads: 1 })
    expect(await lines(threadId)).toHaveLength(4)
  })

  it('with no existing direct chat the reminder still works and no thread or line is created', async () => {
    const w = await world()
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    expect(await counts()).toEqual({ reminders: 1, notices: 1, updates: 0, threads: 0 })
    expect((await pendingRow(w.coach)).remindedText).toMatch(/^Reminded /)
  })

  it('a blocked family gets no line, but the existing reminder behavior is unchanged', async () => {
    const w = await world()
    const threadId = await withThread(w)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.dave.userId])
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    expect(await counts()).toEqual({ reminders: 1, notices: 1, updates: 0, threads: 1 })
    expect(await lines(threadId)).toEqual([])
  })

  it('a name or title the typed line cannot show, or a failing Chat write, never rolls back the reminder', async () => {
    const w = await world()
    const threadId = await withThread(w)
    await db.query(`UPDATE users SET display_name = ' ' WHERE id = $1`, [w.dave.userId])
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    expect(await counts()).toEqual({ reminders: 1, notices: 1, updates: 0, threads: 1 })
    await db.query(`UPDATE users SET display_name = 'Dave Kim' WHERE id = $1`, [w.dave.userId])
    await db.query(`UPDATE payment_reminders SET sent_at = sent_at - interval '25 hours'`)
    await db.query(`ALTER TABLE messages ADD CONSTRAINT no_updates_for_test CHECK (kind <> 'update')`)
    try {
      await as(w.coach)('money.remind', { registrationId: w.registrationId })
    } finally {
      await db.query(`ALTER TABLE messages DROP CONSTRAINT no_updates_for_test`)
    }
    expect(await counts()).toEqual({ reminders: 2, notices: 2, updates: 0, threads: 1 })
    expect(await lines(threadId)).toEqual([])
  })

  it('a title with a control character is cleaned for the line and still renders', async () => {
    const w = await world()
    const threadId = await withThread(w)
    await db.query(`UPDATE events SET title = $1`, [`Junior\u0007 Camp`])
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    expect((await lines(threadId)).map((line) => line.body)).toEqual(['You reminded Dave to pay $240 for Junior Camp.', 'Alex reminded you to pay $240 for Junior Camp.'])
    expect((await counts()).reminders).toBe(1)
  })

  it('foreign people are refused, write nothing, and cannot read the thread', async () => {
    const w = await world()
    const threadId = await withThread(w)
    const other = await makeProvider('Sam Okafor')
    const stranger = await makeUser('Olive Out')
    const before = await counts()
    await expect(as(other)('money.remind', { registrationId: w.registrationId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.dave)('money.remind', { registrationId: w.registrationId })).rejects.toBeTruthy()
    await expect(as(null)('money.remind', { registrationId: w.registrationId })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(await counts()).toEqual(before)
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    await expect(as(stranger)('messages.read', { threadId })).rejects.toBeTruthy()
    expect((await as(stranger)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending).toEqual([])
    expect((await as(other)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending).toEqual([])
  })

  it('a match or tournament sign-up keeps its one notice but gets no line and no indicator', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
    const sam = await makeUser('Sam Okafor')
    const made = await as(coach)('events.create', {
      kind: 'match', title: 'Fall Open', audience: 'adults', methods: ['venmo'], capacity: 300,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
      options: [{ label: 'Open singles', priceCents: 5000, capacity: 16, division: { format: 'singles', gender: 'open', ageMin: null, ageMax: null, level: null } }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const signed = await as(sam)('events.register', { eventId: made.event.id, optionId, playerId: sam.playerId, photoConsent: true, method: 'venmo' } as never)
    const threadId = (await as(sam)('messages.start', { providerId: coach.providerId })).threadId
    expect((await pendingRow(coach)).actions.map((a) => a.key)).toContain('remind')
    await as(coach)('money.remind', { registrationId: signed.registration.id })
    expect(await counts()).toEqual({ reminders: 1, notices: 1, updates: 0, threads: 1 })
    expect(await lines(threadId)).toEqual([])
    expect((await pendingRow(coach)).remindedText).toBeNull()
  })

  it('a two-player camp order Remind stays as it was: one notice, no line, no indicator', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
    const dave = await makeUser('Dave Kim')
    const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-remind-order', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    await as(coach)('money.remind', { orderId: signed.order!.id })
    expect(await counts()).toEqual({ reminders: 2, notices: 1, updates: 0, threads: 1 })
    expect(await lines(threadId)).toEqual([])
    expect((await pendingRow(coach)).remindedText).toBeNull()
  })

  it('a pending refund on the same camp sign-up never shows Reminded from the earlier payment reminder', async () => {
    const w = await world()
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    await as(w.coach)('events.markPaid', { registrationId: w.registrationId, method: 'venmo' })
    await db.query(`INSERT INTO refunds_due (id, provider_id, registration_id, amount_cents, method, reason) VALUES ('rfd_remind_1', $1, $2, 24000, 'venmo', 'cancelled')`, [w.coach.providerId, w.registrationId])
    expect(Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM payment_reminders WHERE registration_id = $1 AND kind = 'manual'`, [w.registrationId]))[0].n)).toBe(1)
    const pending = (await as(w.coach)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending
    expect(pending).toEqual([expect.objectContaining({ kind: 'registration', ref: w.registrationId, side: 'receive', state: 'due', remindedText: null })])
  })

  it('the indicator follows the recorded manual reminder only, and an automatic one never sets it', async () => {
    const w = await world()
    await db.query(`INSERT INTO payment_reminders (id, registration_id, kind, step) VALUES ('prm_auto_1', $1, 'auto', 1)`, [w.registrationId])
    expect((await pendingRow(w.coach)).remindedText).toBeNull()
  })

  it('booking reminders post the manual reminder and not-received lines, one notice, no indicator', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const sessionId = (await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null })).sessionIds[0]
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    await as(coach)('money.remind', { bookingId: booked.booking.id })
    expect(await counts()).toEqual({ reminders: 1, notices: 1, updates: 3, threads: 1 })
    const [sess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const item = `${new Intl.DateTimeFormat('en-US', { timeZone: sess.timezone, weekday: 'short' }).format(new Date(sess.startsAt))}\u2019s private lesson`
    const rows = await lines(threadId)
    expect(rows.map((r) => `${r.audience}|${r.body}`).sort()).toEqual([
      `coach|You haven\u2019t received $90 for ${item}.`,
      `coach|You reminded Dave to pay $90 for ${item}.`,
      `others|Alex reminded you to pay $90 for ${item}.`,
    ])
    for (const r of rows) {
      expect(r.subjectType).toBe('booking')
      expect(r.subjectId).toBe(booked.booking.id)
      expect(r.recipient).toBe(r.audience === 'coach' ? coach.userId : dave.userId)
    }
    expect((await pendingRow(coach)).remindedText).toBeNull()
  })

  it('registration reminder rows carry paymentId for Money focus', async () => {
    const w = await world()
    const threadId = await withThread(w)
    await as(w.coach)('money.remind', { registrationId: w.registrationId })
    const [prm] = await db.query<{ id: string }>(
      `SELECT id FROM payment_reminders WHERE registration_id = $1 ORDER BY sent_at DESC LIMIT 1`, [w.registrationId])
    expect(prm?.id).toMatch(/^prm_/)
    const read = await as(w.coach)('messages.read', { threadId }) as unknown as { messages: Record<string, unknown>[] }
    const upd = read.messages.filter((m) => (m.update as { kind: string } | null)?.kind === 'payment_remind')
    expect(upd.length).toBeGreaterThan(0)
    for (const m of upd) expect((m.update as { paymentId: string | null }).paymentId).toBe(prm.id)
  })
})
