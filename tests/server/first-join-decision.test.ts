import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { FIRST_JOIN_MIGRATION, recordBookingFirstJoin, recordGroupFirstJoin, recordRegistrationFirstJoin } from '@/server/modules/users/first-join'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
const pref = (who: Actor, on: boolean) => as(who)('account.update', { showNameInNewGroups: on })
const decisions = (userId: string) => db.query<{ kind: string; source_id: string; show_name: boolean }>(
  `SELECT kind, source_id, show_name FROM chat_first_join WHERE user_id = $1 ORDER BY kind, source_id`, [userId])
const decisionOf = async (userId: string, kind: string, sourceId: string) => (await decisions(userId)).find((d) => d.kind === kind && d.source_id === sourceId)?.show_name ?? null
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

async function coachWorld() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  return coach
}

const clinic = (coach: ProviderActor, extra: Record<string, unknown> = {}) => makeSeries(coach, {
  title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00', ...extra })

async function camp(coach: ProviderActor, capacity = 10) {
  const start = addDays(todayIn(LA), 14)
  const detail = await as(coach)('events.create', {
    title: 'Open Camp', audience: 'all', methods: [], capacity,
    schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  return { eventId: detail.event.id as string, optionId: (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id as string }
}
const register = (who: Actor, c: { eventId: string; optionId: string }, playerId: string) =>
  as(who)('events.register', { eventId: c.eventId, optionId: c.optionId, playerId, photoConsent: true, waiver: null } as never)

describe('first-join decision: offerings (bookings)', () => {
  it('reads the current setting at the actual confirmed booking and keeps it when the setting changes later', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const [on, off] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    await pref(on, true)
    await as(on)('bookings.create', { sessionId: series.sessionIds[0] })
    await as(off)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(await decisionOf(on.userId, 'offering', series.offering.id)).toBe(true)
    expect(await decisionOf(off.userId, 'offering', series.offering.id)).toBe(false)
    await pref(on, false)
    await pref(off, true)
    expect(await decisionOf(on.userId, 'offering', series.offering.id)).toBe(true)
    expect(await decisionOf(off.userId, 'offering', series.offering.id)).toBe(false)
  })

  it('a later booking in the same offering is a repeat, not a new join: the first decision stands whatever the setting now is', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const me = await makeUser('Maya Chen')
    await as(me)('bookings.create', { sessionId: series.sessionIds[0] })
    await pref(me, true)
    await as(me)('bookings.create', { sessionId: series.sessionIds[1] })
    expect(await decisionOf(me.userId, 'offering', series.offering.id)).toBe(false)
  })

  it('ON while requesting, saved OFF, then approved: the decision is made at approval and reads OFF; never on from the request', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach, { levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5 })
    const [a, b] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    await pref(a, true)
    await pref(b, false)
    const ra = await as(a)('bookings.create', { sessionId: series.sessionIds[0] })
    const rb = await as(b)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(ra.booking.status).toBe('requested')
    expect(await decisions(a.userId)).toEqual([])
    await pref(a, false)
    await pref(b, true)
    await as(coach)('bookings.approve', { bookingId: ra.booking.id })
    await as(coach)('bookings.approve', { bookingId: rb.booking.id })
    expect(await decisionOf(a.userId, 'offering', series.offering.id)).toBe(false)
    expect(await decisionOf(b.userId, 'offering', series.offering.id)).toBe(true)
  })

  it('a booking for a child, or an account without persisted adult standing, never decides on', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const [parent, notAdult] = await Promise.all([makeUser('Dana Cruz'), makeUser('Rae Outsider')])
    const kid = await addKid(parent, 'Leo Cruz')
    await pref(parent, true)
    await pref(notAdult, true)
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [notAdult.userId])
    await as(parent)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
    await as(notAdult)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(await decisionOf(parent.userId, 'offering', series.offering.id)).toBe(false)
    expect(await decisionOf(notAdult.userId, 'offering', series.offering.id)).toBe(false)
  })

  it('an older booking row of any status, or a past membership, means the first join cannot be proven: no decision, the alias stays', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const [cancelled, member] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    await pref(cancelled, true)
    const first = await as(cancelled)('bookings.create', { sessionId: series.sessionIds[0] })
    await as(cancelled)('bookings.cancel', { bookingId: first.booking.id })
    await db.query(`DELETE FROM chat_first_join WHERE user_id = $1`, [cancelled.userId])
    await as(cancelled)('bookings.create', { sessionId: series.sessionIds[1] })
    expect(await decisions(cancelled.userId)).toEqual([])

    const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
    await db.query(`INSERT INTO conversation_members (conversation_id, user_id, left_at) VALUES ($1, $2, now())`, [threadId, member.userId])
    await pref(member, true)
    await as(member)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(await decisions(member.userId)).toEqual([])
  })
})

describe('first-join decision: the helper itself is idempotent and only fires on a real eligible transition', () => {
  it('re-running the helper for the same confirmed booking never overwrites the decision, and a booking that is not confirmed decides nothing', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach, { levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5 })
    const [a, b] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    await as(a)('players.update', { playerId: a.playerId, ntrp: 4 })
    await pref(a, true)
    const booked = await as(a)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(await decisionOf(a.userId, 'offering', series.offering.id)).toBe(true)
    await pref(a, false)
    await recordBookingFirstJoin(db, booked.booking.id, 'requested')
    await recordBookingFirstJoin(db, booked.booking.id, 'requested')
    expect(await decisionOf(a.userId, 'offering', series.offering.id)).toBe(true)
    await pref(b, true)
    const request = await as(b)('bookings.create', { sessionId: series.sessionIds[0] })
    expect(request.booking.status).toBe('requested')
    await recordBookingFirstJoin(db, request.booking.id, 'requested')
    expect(await decisions(b.userId)).toEqual([])
  })

  it('a registration that is waitlisted decides nothing, an older registration row blocks a later decision, and a past membership blocks it too', async () => {
    const coach = await coachWorld()
    const c = await camp(coach, 1)
    const [first, waiting, again] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Rae Outsider')])
    await register(first, c, first.playerId!)
    await pref(waiting, true)
    await register(waiting, c, waiting.playerId!)
    const waitId = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1`, [waiting.userId]))[0].id
    await recordRegistrationFirstJoin(db, waitId, 'waitlisted')
    expect(await decisions(waiting.userId)).toEqual([])

    const c2 = await camp(coach)
    await register(again, c2, again.playerId!)
    await db.query(`DELETE FROM chat_first_join WHERE user_id = $1`, [again.userId])
    const older = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1 AND event_id = $2`, [again.userId, c2.eventId]))[0].id
    await db.query(`UPDATE event_registrations SET created_at = created_at - interval '1 day', status = 'cancelled' WHERE id = $1`, [older])
    await pref(again, true)
    await db.query(`INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, payment_status, photo_consent)
      SELECT 'reg_newer', event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, 'confirmed', 0, 'none', photo_consent FROM event_registrations WHERE id = $1`, [older])
    await recordRegistrationFirstJoin(db, 'reg_newer', 'waitlisted')
    expect(await decisions(again.userId)).toEqual([])

    const c3 = await camp(coach)
    const { threadId } = await as(coach)('messages.start', { eventId: c3.eventId })
    await db.query(`INSERT INTO conversation_members (conversation_id, user_id, left_at) VALUES ($1, $2, now())`, [threadId, first.userId])
    await db.query(`DELETE FROM chat_first_join WHERE user_id = $1`, [first.userId])
    await pref(first, true)
    await register(first, c3, first.playerId!)
    expect(await decisions(first.userId)).toEqual([])
  })
})

describe('first-join decision: provider block, ties and historical retries', () => {
  it('an account blocked by the coach never gets a decision, whatever the setting; unblocking later changes nothing', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const me = await makeUser('Maya Chen')
    await pref(me, true)
    const bookingId = await forceBooking(series.sessionIds[0], me)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, me.userId])
    await recordBookingFirstJoin(db, bookingId, 'requested')
    expect(await decisions(me.userId)).toEqual([])
    await pref(me, false)
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1`, [coach.providerId])
    await recordBookingFirstJoin(db, bookingId, 'requested')
    expect(await decisionOf(me.userId, 'offering', series.offering.id)).toBe(false)
  })

  it('a block placed after a decision does not rewrite it', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const me = await makeUser('Maya Chen')
    await pref(me, true)
    await as(me)('bookings.create', { sessionId: series.sessionIds[0] })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, me.userId])
    await pref(me, false)
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1`, [coach.providerId])
    expect(await decisionOf(me.userId, 'offering', series.offering.id)).toBe(true)
  })

  it('rows that tie on the creation instant are one admission only for the same player; a tie across players is ambiguous and decides nothing', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const [same, across] = await Promise.all([makeUser('Maya Chen'), makeUser('Dana Cruz')])
    await pref(same, true)
    await pref(across, true)
    const kid = await addKid(across, 'Leo Cruz')
    const a1 = await forceBooking(series.sessionIds[0], same)
    const a2 = await forceBooking(series.sessionIds[1], same)
    const b1 = await forceBooking(series.sessionIds[0], across)
    await db.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents)
      SELECT 'bkg_kid', session_id, offering_id, provider_id, $2, 'Leo Cruz', booked_by_user_id, 'confirmed', pay_method, price_cents FROM bookings WHERE id = $1`, [b1, kid.id])
    await db.query(`UPDATE bookings SET created_at = '2030-01-01T00:00:00Z' WHERE id = ANY($1)`, [[a1, a2, b1, 'bkg_kid']])
    await recordBookingFirstJoin(db, a1, 'requested')
    await recordBookingFirstJoin(db, b1, 'requested')
    expect(await decisionOf(same.userId, 'offering', series.offering.id)).toBe(true)
    expect(await decisions(across.userId)).toEqual([])
  })

  it('a blocked account gets no decision for a registration or a group add either', async () => {
    const coach = await coachWorld()
    const c = await camp(coach)
    const me = await makeUser('Maya Chen')
    await pref(me, true)
    await register(me, c, me.playerId!)
    const regId = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1`, [me.userId]))[0].id
    await db.query(`DELETE FROM chat_first_join`)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, me.userId])
    await recordRegistrationFirstJoin(db, regId, 'waitlisted')
    expect(await decisions(me.userId)).toEqual([])
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1`, [coach.providerId])
    const series = await clinic(coach)
    await as(me)('bookings.create', { sessionId: series.sessionIds[0] })
    const { groupId } = await as(coach)('groups.create', { name: 'Crew', playerIds: [me.playerId!] })
    await db.query(`DELETE FROM chat_first_join`)
    await db.query(`DELETE FROM conversation_members WHERE conversation_id IN (SELECT id FROM conversations WHERE group_id = $1)`, [groupId])
    await recordGroupFirstJoin(db, groupId, [me.playerId!])
    expect(await decisionOf(me.userId, 'group', groupId)).toBe(true)
    await db.query(`DELETE FROM chat_first_join`)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, me.userId])
    await recordGroupFirstJoin(db, groupId, [me.playerId!])
    expect(await decisions(me.userId)).toEqual([])
  })

  it('registration rows that tie on the creation instant decide only for the same player', async () => {
    const coach = await coachWorld()
    const c = await camp(coach)
    const [same, across] = await Promise.all([makeUser('Maya Chen'), makeUser('Dana Cruz')])
    const kid = await addKid(across, 'Leo Cruz')
    await pref(same, true)
    await pref(across, true)
    await register(same, c, same.playerId!)
    await register(across, c, across.playerId!)
    const clone = (id: string, from: string, player: string, status: string) => db.query(`INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents, payment_status, photo_consent)
      SELECT $1, event_id, option_id, provider_id, $3, 'Leo Cruz', booked_by_user_id, $4, 0, 'none', photo_consent FROM event_registrations WHERE id = $2`, [id, from, player, status])
    const mine = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1`, [same.userId]))[0].id
    const theirs = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1`, [across.userId]))[0].id
    await clone('reg_same_tie', mine, same.playerId!, 'cancelled')
    await clone('reg_kid_tie', theirs, kid.id, 'confirmed')
    await db.query(`UPDATE event_registrations SET created_at = '2030-01-01T00:00:00Z' WHERE id = ANY($1)`, [[mine, 'reg_same_tie', theirs, 'reg_kid_tie']])
    await db.query(`DELETE FROM chat_first_join`)
    await recordRegistrationFirstJoin(db, mine, 'waitlisted')
    await recordRegistrationFirstJoin(db, theirs, 'waitlisted')
    expect(await decisionOf(same.userId, 'event', c.eventId)).toBe(true)
    expect(await decisions(across.userId)).toEqual([])
  })

  it('a booking or registration that was already confirmed is never activated by a retry', async () => {
    const coach = await coachWorld()
    const series = await clinic(coach)
    const me = await makeUser('Maya Chen')
    await pref(me, true)
    const bookingId = await forceBooking(series.sessionIds[0], me)
    await recordBookingFirstJoin(db, bookingId, 'confirmed')
    await recordBookingFirstJoin(db, bookingId, 'attended')
    expect(await decisions(me.userId)).toEqual([])
    const c = await camp(coach)
    await register(me, c, me.playerId!)
    await db.query(`DELETE FROM chat_first_join WHERE user_id = $1`, [me.userId])
    const regId = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1`, [me.userId]))[0].id
    await recordRegistrationFirstJoin(db, regId, 'confirmed')
    expect(await decisions(me.userId)).toEqual([])
  })
})

describe('first-join decision: events (registrations)', () => {
  it('reads the current setting at confirmed registration; a waitlisted entry decides only when admitted', async () => {
    const coach = await coachWorld()
    const c = await camp(coach, 1)
    const [first, waiting] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    await pref(first, true)
    await pref(waiting, true)
    await register(first, c, first.playerId!)
    await register(waiting, c, waiting.playerId!)
    expect(await decisionOf(first.userId, 'event', c.eventId)).toBe(true)
    expect(await decisions(waiting.userId)).toEqual([])
    await pref(waiting, false)
    const reg = (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE booked_by_user_id = $1`, [waiting.userId]))[0].id
    await as(coach)('events.admit', { registrationId: reg })
    expect(await decisionOf(waiting.userId, 'event', c.eventId)).toBe(false)
  })

  it('a registration made for a child decides off for the parent', async () => {
    const coach = await coachWorld()
    const c = await camp(coach)
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    await pref(parent, true)
    await register(parent, c, kid.id)
    expect(await decisionOf(parent.userId, 'event', c.eventId)).toBe(false)
  })
})

describe('first-join decision: student groups', () => {
  const epoch = async () => (await db.query<{ at: Date }>(`SELECT applied_at AS at FROM schema_migrations WHERE version = $1`, [FIRST_JOIN_MIGRATION]))[0].at

  async function groupWorld() {
    const coach = await coachWorld()
    const [maya, sam, dana] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Dana Cruz')])
    const series = await clinic(coach)
    for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
    const kid = await addKid(dana, 'Leo Cruz')
    await as(dana)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
    await db.query(`DELETE FROM chat_first_join`)
    return { coach, maya, sam, dana, kid }
  }

  it('a group created after the migration decides at first add from the current setting; a child member decides off', async () => {
    const w = await groupWorld()
    await pref(w.maya, true)
    const { groupId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.maya.playerId!, w.sam.playerId!, w.kid.id] })
    expect(await decisionOf(w.maya.userId, 'group', groupId)).toBe(true)
    expect(await decisionOf(w.sam.userId, 'group', groupId)).toBe(false)
    expect(await decisionOf(w.dana.userId, 'group', groupId)).toBe(false)
  })

  it('a genuinely new member of a group that predates the migration stays aliased: no decision is made, by design (legacy-group cost)', async () => {
    const w = await groupWorld()
    const { groupId } = await as(w.coach)('groups.create', { name: 'Old crew', playerIds: [w.sam.playerId!] })
    await db.query(`DELETE FROM chat_first_join`)
    await db.query(`UPDATE student_groups SET created_at = $2 WHERE id = $1`, [groupId, new Date((await epoch()).getTime() - 86_400_000)])
    await pref(w.maya, true)
    await as(w.coach)('groups.add', { groupId, playerIds: [w.maya.playerId!] })
    expect(await decisions(w.maya.userId)).toEqual([])
    expect(await decisions(w.sam.userId)).toEqual([])
  })

  it('a missing migration marker makes every group add undecided', async () => {
    const w = await groupWorld()
    await pref(w.maya, true)
    const saved = (await db.query<{ version: string; applied_at: Date }>(`SELECT version, applied_at FROM schema_migrations WHERE version = $1`, [FIRST_JOIN_MIGRATION]))[0]
    await db.query(`DELETE FROM schema_migrations WHERE version = $1`, [FIRST_JOIN_MIGRATION])
    try {
      const { groupId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.maya.playerId!] })
      expect(await decisionOf(w.maya.userId, 'group', groupId)).toBeNull()
    } finally {
      await db.query(`INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)`, [saved.version, saved.applied_at])
    }
  })

  it('a past membership row for the group blocks a new decision even for a post-migration group', async () => {
    const w = await groupWorld()
    const { groupId, threadId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.sam.playerId!] })
    await as(w.sam)('messages.members', { threadId })
    await db.query(`DELETE FROM chat_first_join`)
    await db.query(`DELETE FROM student_group_members WHERE group_id = $1`, [groupId])
    await pref(w.sam, true)
    await as(w.coach)('groups.add', { groupId, playerIds: [w.sam.playerId!] })
    expect(await decisions(w.sam.userId)).toEqual([])
  })

  it('removal writes an off-only tombstone that never overwrites an existing decision, and a re-add never turns the current setting into a new join', async () => {
    const w = await groupWorld()
    await pref(w.maya, true)
    const { groupId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.maya.playerId!, w.sam.playerId!] })
    await pref(w.sam, true)
    await as(w.coach)('groups.remove', { groupId, playerIds: [w.maya.playerId!, w.sam.playerId!] })
    expect(await decisionOf(w.maya.userId, 'group', groupId)).toBe(true)
    expect(await decisionOf(w.sam.userId, 'group', groupId)).toBe(false)
    await as(w.coach)('groups.add', { groupId, playerIds: [w.maya.playerId!, w.sam.playerId!] })
    expect(await decisionOf(w.maya.userId, 'group', groupId)).toBe(true)
    expect(await decisionOf(w.sam.userId, 'group', groupId)).toBe(false)
  })

  it('removal for a member without any decision tombstones off; re-adding while the setting is on stays off', async () => {
    const w = await groupWorld()
    const { groupId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.sam.playerId!] })
    await db.query(`DELETE FROM chat_first_join WHERE user_id = $1`, [w.sam.userId])
    await as(w.coach)('groups.remove', { groupId, playerIds: [w.sam.playerId!] })
    expect(await decisionOf(w.sam.userId, 'group', groupId)).toBe(false)
    await pref(w.sam, true)
    await as(w.coach)('groups.add', { groupId, playerIds: [w.sam.playerId!] })
    expect(await decisionOf(w.sam.userId, 'group', groupId)).toBe(false)
  })

  it('removing a kid tombstones the parent’s groups off, and an existing decision is never overwritten', async () => {
    const w = await groupWorld()
    const series = await clinic(w.coach, { title: 'Second Clinic', startTime: '10:00' })
    const kid2 = await addKid(w.dana, 'Mia Cruz')
    const booked = await as(w.dana)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid2.id] })
    await as(w.dana)('bookings.cancel', { bookingId: booked.booking.id })
    const { groupId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [kid2.id] })
    await db.query(`DELETE FROM chat_first_join WHERE user_id = $1`, [w.dana.userId])
    await as(w.dana)('family.removeJunior', { playerId: kid2.id })
    expect(await decisionOf(w.dana.userId, 'group', groupId)).toBe(false)
    expect(await db.query(`SELECT 1 FROM student_group_members WHERE group_id = $1`, [groupId])).toHaveLength(0)
    await db.query(`UPDATE chat_first_join SET show_name = true WHERE user_id = $1 AND source_id = $2`, [w.dana.userId, groupId])
    const kid3 = await addKid(w.dana, 'Zoe Cruz')
    const b3 = await as(w.dana)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid3.id] })
    await as(w.dana)('bookings.cancel', { bookingId: b3.booking.id })
    await as(w.coach)('groups.add', { groupId, playerIds: [kid3.id] })
    await as(w.dana)('family.removeJunior', { playerId: kid3.id })
    expect(await decisionOf(w.dana.userId, 'group', groupId)).toBe(true)
  })
})

describe('first-join decision: coverage canary over the confirmation write sites', () => {
  const read = (p: string) => readFileSync(p, 'utf8')
  const count = (text: string, needle: string) => text.split(needle).length - 1

  it('every write that sets a booking or registration confirmed is followed by the decision, and no new such write appears unnoticed', () => {
    const engine = read('src/server/modules/bookings/engine.ts')
    expect(count(engine, "SET status = 'confirmed'")).toBe(2)
    expect(count(engine, 'await recordBookingFirstJoin(')).toBe(3)
    expect(engine).toMatch(/if \(a\.status === 'confirmed'\) await recordBookingFirstJoin\(t, bookingId, before\)/)
    const regs = read('src/server/modules/events/registrations.ts')
    expect(count(regs, "SET status = 'confirmed'")).toBe(2)
    expect(count(regs, 'await recordRegistrationFirstJoin(')).toBe(3)
    const people = read('src/server/modules/clients/people.ts')
    expect(count(people, 'INSERT INTO student_group_members')).toBe(2)
    expect(count(people, 'await recordGroupFirstJoin(')).toBe(2)
    expect(count(people, 'DELETE FROM student_group_members')).toBe(1)
    expect(count(people, 'await tombstoneGroupRemoval(')).toBe(1)
    const guardians = read('src/server/modules/users/guardians.ts')
    expect(count(guardians, 'DELETE FROM student_group_members')).toBe(1)
    expect(count(guardians, 'await tombstonePlayerGroups(')).toBe(1)
  })
})
