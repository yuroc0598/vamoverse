import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import * as channels from '@/server/modules/notifications/channels'
import { resetDb } from '../helpers/db'
import { inDays, inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

afterEach(async () => {
  vi.restoreAllMocks()
  await db.query(`DROP TRIGGER IF EXISTS vv_thread_fail ON conversations`)
  await db.query(`DROP FUNCTION IF EXISTS vv_thread_fail()`)
  await db.query(`DROP TRIGGER IF EXISTS vv_alias_fail ON conversation_members`)
  await db.query(`DROP FUNCTION IF EXISTS vv_alias_fail()`)
})

const failThreadInserts = async () => {
  await db.query(`CREATE FUNCTION vv_thread_fail() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RAISE EXCEPTION 'thread insert unavailable'; END $fn$`)
  await db.query(`CREATE TRIGGER vv_thread_fail BEFORE INSERT ON conversations FOR EACH ROW EXECUTE FUNCTION vv_thread_fail()`)
}
const allowThreadInserts = async () => {
  await db.query(`DROP TRIGGER vv_thread_fail ON conversations`)
  await db.query(`DROP FUNCTION vv_thread_fail()`)
}

const failAliasWrites = async () => {
  await db.query(`CREATE FUNCTION vv_alias_fail() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN IF OLD.alias IS NULL AND NEW.alias IS NOT NULL THEN RAISE EXCEPTION 'alias writes unavailable'; END IF; RETURN NEW; END $fn$`)
  await db.query(`CREATE TRIGGER vv_alias_fail BEFORE UPDATE OF alias, alias_noun ON conversation_members FOR EACH ROW EXECUTE FUNCTION vv_alias_fail()`)
}

const campInput = (over: Record<string, unknown> = {}) => {
  const startDate = daysFromToday(10)
  return {
    title: 'Winter Camp', audience: 'adults', methods: [], capacity: 10,
    schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }], waiverBody: null, ...over,
  } as never
}

const draftCamp = async (coach: ProviderActor, over: Record<string, unknown> = {}) => (await as(coach)('events.create', campInput(over))).event.id as string

const eventThreads = (eventId?: string) => db.query<{ id: string; mode: string; title: string; providerId: string; kind: string }>(
  `SELECT id, mode, title, provider_id AS "providerId", kind FROM conversations WHERE kind = 'event'${eventId ? ' AND event_id = $1' : ''} ORDER BY id`, eventId ? [eventId] : [])
const offeringThreads = (offeringId: string) => db.query<{ id: string; mode: string; title: string }>(`SELECT id, mode, title FROM conversations WHERE offering_id = $1`, [offeringId])
const members = (threadId: string) => db.query<{ userId: string; alias: string | null }>(`SELECT user_id AS "userId", alias FROM conversation_members WHERE conversation_id = $1 AND left_at IS NULL ORDER BY user_id`, [threadId])
const sideEffects = async () => (await db.query<{ messages: number; notices: number }>(
  `SELECT (SELECT count(*)::int FROM messages) AS messages, (SELECT count(*)::int FROM notifications) AS notices`))[0]
const counts = async () => (await db.query<{ conversations: number; members: number; offerings: number; events: number }>(
  `SELECT (SELECT count(*)::int FROM conversations) AS conversations, (SELECT count(*)::int FROM conversation_members) AS members, (SELECT count(*)::int FROM offerings) AS offerings, (SELECT count(*)::int FROM events) AS events`))[0]
const threadsOf = async (who: ProviderActor) => (await as(who)('messages.threads', {})) as { id: string; kind: string; title: string }[]

describe('events.publish creates the existing-kind event chat at the true draft to published transition', () => {
  it('creates exactly one chat with the creator as the only member before any sign-up, and it shows in the creator’s Chat', async () => {
    const coach = await makeProvider('Alex Rivera')
    const id = await draftCamp(coach)
    expect(await eventThreads(id)).toEqual([])
    expect((await threadsOf(coach)).filter((t) => t.kind === 'event')).toEqual([])
    const before = await sideEffects()
    await as(coach)('events.publish', { eventId: id })
    const threads = await eventThreads(id)
    expect(threads).toHaveLength(1)
    expect(threads[0]).toMatchObject({ kind: 'event', mode: 'chat', title: 'Winter Camp', providerId: coach.providerId })
    expect((await members(threads[0].id)).map((m) => m.userId)).toEqual([coach.userId])
    const listed = (await threadsOf(coach)).filter((t) => t.kind === 'event')
    expect(listed.map((t) => t.id)).toEqual([threads[0].id])
    expect(await sideEffects()).toEqual(before)
    expect((await as(coach)('messages.start', { eventId: id })).threadId).toBe(threads[0].id)
    expect(await eventThreads(id)).toHaveLength(1)
  })

  it('uses announcement mode for a juniors camp and the event title as stored', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const id = await draftCamp(coach, { audience: 'juniors', title: 'Junior Camp', ageMin: 8, ageMax: 14 })
    await as(coach)('events.publish', { eventId: id })
    expect(await eventThreads(id)).toMatchObject([{ mode: 'announcement', title: 'Junior Camp' }])
  })

  it('adds an accepted co-host as a member at creation, with the same alias path, and leaves a pending invitee out', async () => {
    const coach = await makeProvider('Alex Rivera')
    const cohost = await makeProvider('Jo Lee')
    const pending = await makeProvider('Pat Quinn')
    const id = await draftCamp(coach)
    await as(coach)('events.inviteHost', { eventId: id, userId: cohost.userId })
    await as(cohost)('events.respondHost', { eventId: id, accept: true })
    await as(coach)('events.inviteHost', { eventId: id, userId: pending.userId })
    expect(await eventThreads(id)).toEqual([])
    await as(coach)('events.publish', { eventId: id })
    const [thread] = await eventThreads(id)
    expect(thread).toMatchObject({ kind: 'event', title: 'Winter Camp', providerId: coach.providerId })
    const joined = await members(thread.id)
    expect(joined.map((m) => m.userId).sort()).toEqual([coach.userId, cohost.userId].sort())
    expect(joined.map((m) => m.userId)).not.toContain(pending.userId)
    expect(joined.every((m) => typeof m.alias === 'string' && m.alias.length > 0)).toBe(true)
    expect(new Set(joined.map((m) => m.alias)).size).toBe(2)
    expect((await threadsOf(cohost as unknown as ProviderActor)).filter((t) => t.kind === 'event').map((t) => t.id)).toEqual([thread.id])
    expect((await threadsOf(pending as unknown as ProviderActor)).filter((t) => t.kind === 'event')).toEqual([])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n).toBe(0)
    expect(await eventThreads(id)).toHaveLength(1)
    expect((await as(cohost)('messages.start', { eventId: id })).threadId).toBe(thread.id)
    expect(await eventThreads(id)).toHaveLength(1)
    expect((await members(thread.id)).length).toBe(2)
  })

  it('does not add a co-host who accepts only after the publish until the existing membership paths run, and never changes the creator', async () => {
    const coach = await makeProvider('Alex Rivera')
    const cohost = await makeProvider('Jo Lee')
    const id = await draftCamp(coach)
    await as(coach)('events.inviteHost', { eventId: id, userId: cohost.userId })
    await as(coach)('events.publish', { eventId: id })
    const [thread] = await eventThreads(id)
    expect((await members(thread.id)).map((m) => m.userId)).toEqual([coach.userId])
    await as(cohost)('events.respondHost', { eventId: id, accept: true })
    await as(cohost)('messages.start', { eventId: id })
    expect((await members(thread.id)).map((m) => m.userId).sort()).toEqual([coach.userId, cohost.userId].sort())
    expect(await eventThreads(id)).toHaveLength(1)
  })

  it('creates nothing on a draft save, an update or a refused publish, and a repeat or concurrent double publish leaves exactly one chat', async () => {
    const coach = await makeProvider('Alex Rivera')
    const stranger = await makeProvider('Taylor Quinn')
    const id = await draftCamp(coach)
    await as(coach)('events.update', { eventId: id, title: 'Renamed Camp' } as never).catch(() => undefined)
    await expect(as(stranger)('events.publish', { eventId: id })).rejects.toBeTruthy()
    expect(await eventThreads()).toEqual([])
    expect((await db.query<{ status: string }>(`SELECT status FROM events WHERE id = $1`, [id]))[0].status).toBe('draft')
    const results = await Promise.allSettled([as(coach)('events.publish', { eventId: id }), as(coach)('events.publish', { eventId: id })])
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1)
    expect(await eventThreads(id)).toHaveLength(1)
    await expect(as(coach)('events.publish', { eventId: id })).rejects.toMatchObject({ details: { reason: 'not_allowed' } })
    expect(await eventThreads(id)).toHaveLength(1)
    expect((await members((await eventThreads(id))[0].id)).length).toBe(1)
  })

  it('rolls the publish back when the chat cannot be created, and a later publish still works', async () => {
    const coach = await makeProvider('Alex Rivera')
    const id = await draftCamp(coach)
    await failThreadInserts()
    await expect(as(coach)('events.publish', { eventId: id })).rejects.toThrow(/thread insert unavailable/)
    expect((await db.query<{ status: string; publishedAt: Date | null }>(`SELECT status, published_at AS "publishedAt" FROM events WHERE id = $1`, [id]))[0]).toEqual({ status: 'draft', publishedAt: null })
    expect(await eventThreads()).toEqual([])
    await allowThreadInserts()
    await as(coach)('events.publish', { eventId: id })
    expect(await eventThreads(id)).toHaveLength(1)
  })

  it('does not backfill: an event whose chat is missing gets none until the existing lazy paths run, and with no sign-up the list never creates one', async () => {
    const coach = await makeProvider('Alex Rivera')
    const id = await draftCamp(coach)
    await as(coach)('events.publish', { eventId: id })
    await db.query(`DELETE FROM conversations WHERE event_id = $1`, [id])
    expect((await threadsOf(coach)).filter((t) => t.kind === 'event')).toEqual([])
    expect(await eventThreads(id)).toEqual([])
    const made = (await as(coach)('messages.start', { eventId: id })).threadId
    expect(await eventThreads(id)).toMatchObject([{ id: made }])
  })
})

describe('offerings.create creates the existing-kind chat inside the create transaction', () => {
  it('creates one chat for a group lesson and a semi-private lesson, with the coach as the only member, and none for private or hitting', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    const before = await sideEffects()
    const group = await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4 })
    const semi = await makeSeries(coach, { kind: 'semi_private', title: 'Pair lesson', capacity: 2, startTime: '09:00' })
    const priv = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, startTime: '11:00', priceCents: 5000, methods: ['cash'] })
    const hit = await makeSeries(coach, { kind: 'hitting', title: 'Hitting', capacity: 1, startTime: '13:00', priceCents: 4000, methods: ['cash'] })
    for (const made of [group, semi]) {
      const threads = await offeringThreads(made.offering.id)
      expect(threads).toHaveLength(1)
      expect(threads[0].mode).toBe('chat')
      expect((await members(threads[0].id)).map((m) => m.userId)).toEqual([coach.userId])
    }
    expect((await offeringThreads(group.offering.id))[0].title).toBe('Clinic')
    for (const made of [group, semi]) expect((await members((await offeringThreads(made.offering.id))[0].id)).map((m) => typeof m.alias === 'string' && m.alias.length > 0)).toEqual([true])
    expect(await offeringThreads(priv.offering.id)).toEqual([])
    expect(await offeringThreads(hit.offering.id)).toEqual([])
    expect((await threadsOf(coach)).map((t) => t.title).sort()).toEqual(['Clinic', 'Pair lesson'])
    expect(await sideEffects()).toEqual({ ...before, notices: expect.any(Number) })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n).toBe(0)
    expect((await as(coach)('messages.start', { offeringId: group.offering.id })).threadId).toBe((await offeringThreads(group.offering.id))[0].id)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations WHERE kind = 'offering'`))[0].n).toBe(2)
  })

  it('uses announcement mode for a juniors group lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const made = await makeSeries(coach, { kind: 'group', audience: 'juniors', title: 'Junior clinic', capacity: 6 })
    expect(await offeringThreads(made.offering.id)).toMatchObject([{ mode: 'announcement', title: 'Junior clinic' }])
  })

  it('creates the chat for an invite-only semi-private lesson with the coach alone, and invited or phone-held people gain no access', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const made = await makeSeries(coach, { kind: 'semi_private', title: 'Pair lesson', capacity: 2, priceCents: 6000, methods: ['cash'], forPhone: '+14155550142', forName: 'Jo Park' })
    const threads = await offeringThreads(made.offering.id)
    expect(threads).toHaveLength(1)
    expect((await members(threads[0].id)).map((m) => m.userId)).toEqual([coach.userId])
    const jo = await makeUser('Jo Park')
    await as(jo)('messages.threads', {})
    expect((await members(threads[0].id)).map((m) => m.userId)).toEqual([coach.userId])
  })

  it('makes an invite-only semi-private lesson for an existing connected player with a coach-only chat, until the existing membership qualification holds', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const before = await sideEffects()
    const made = await as(coach)('offerings.create', {
      kind: 'semi_private', title: 'Pair lesson', capacity: 2, priceCents: 6000, methods: ['cash'], startDate: daysFromToday(3), startTime: '18:00', durationMinutes: 60, holidays: 'keep', forPlayerId: maya.playerId,
    } as never)
    expect(made.offering).toMatchObject({ kind: 'semi_private', visibility: 'invite' })
    expect(made.booking).toMatchObject({ status: 'invited' })
    const [thread] = await offeringThreads(made.offering.id)
    expect(thread).toMatchObject({ mode: 'chat', title: 'Pair lesson' })
    expect((await members(thread.id)).map((m) => m.userId)).toEqual([coach.userId])
    expect((await threadsOf(maya as unknown as ProviderActor)).filter((t) => t.id === thread.id)).toEqual([])
    expect((await threadsOf(coach)).filter((t) => t.id === thread.id)).toHaveLength(1)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [thread.id]))[0].n).toBe(0)
    // The coach-side invite posts an `invite` update to the direct thread (coach + others audiences = 2 rows).
    expect((await sideEffects()).messages - before.messages).toBeLessThanOrEqual(3)
    expect(await offeringThreads(made.offering.id)).toHaveLength(1)
    await as(maya)('bookings.acceptInvite', { bookingId: made.booking!.id })
    expect((await threadsOf(maya as unknown as ProviderActor)).filter((t) => t.id === thread.id)).toHaveLength(1)
    expect((await members(thread.id)).map((m) => m.userId).sort()).toEqual([coach.userId, maya.userId].sort())
    expect(await offeringThreads(made.offering.id)).toHaveLength(1)
  })

  it('does not widen a private lesson made for a connected player, which creates no chat at all', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const made = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(3), startTime: '18:00', durationMinutes: 60, holidays: 'keep', forPlayerId: maya.playerId,
    } as never)
    expect(made.booking).toMatchObject({ status: 'invited' })
    expect(await offeringThreads(made.offering.id)).toEqual([])
    expect((await threadsOf(maya as unknown as ProviderActor)).filter((t) => t.kind === 'offering')).toEqual([])
  })

  it('rolls the whole create back when the chat cannot be created, leaving no offering, session or conversation', async () => {
    const coach = await makeProvider('Alex Rivera')
    const before = await counts()
    await failThreadInserts()
    await expect(makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4 })).rejects.toThrow(/thread insert unavailable/)
    expect(await counts()).toEqual(before)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions`))[0].n).toBe(0)
    await allowThreadInserts()
    const made = await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4 })
    expect(await offeringThreads(made.offering.id)).toHaveLength(1)
  })

  it('leaves no chat behind when a refused create never commits (a start time in the past)', async () => {
    const coach = await makeProvider('Alex Rivera')
    const before = await counts()
    await expect(makeSeries(coach, { kind: 'group', startDate: inDays(-2) })).rejects.toBeTruthy()
    expect(await counts()).toEqual(before)
  })
})

describe('alias settlement after commit is best effort', () => {
  it('a failing alias allocation never fails a publish or a create, the chat and member rows stay, and a later read allocates when writes work again', async () => {
    const coach = await makeProvider('Alex Rivera')
    await failAliasWrites()
    const id = await draftCamp(coach)
    await as(coach)('events.publish', { eventId: id })
    const made = await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4 })
    const eventThread = (await eventThreads(id))[0].id
    const offeringThread = (await offeringThreads(made.offering.id))[0].id
    expect((await members(eventThread)).map((m) => [m.userId, m.alias])).toEqual([[coach.userId, null]])
    expect((await members(offeringThread)).map((m) => [m.userId, m.alias])).toEqual([[coach.userId, null]])
    await db.query(`DROP TRIGGER vv_alias_fail ON conversation_members`)
    await db.query(`DROP FUNCTION vv_alias_fail()`)
    await threadsOf(coach)
    expect((await members(eventThread))[0].alias).not.toBeNull()
    expect((await members(offeringThread))[0].alias).not.toBeNull()
  })
})

describe('role availability is unchanged', () => {
  it('a paid-hitter-only provider still cannot create a camp or a group lesson and gets no chat from a hitting lesson', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await expect(as(hitter)('events.create', campInput())).rejects.toMatchObject({ code: 'forbidden' })
    await expect(makeSeries(hitter, { kind: 'group', title: 'Clinic', capacity: 4 })).rejects.toMatchObject({ code: 'forbidden' })
    const made = await makeSeries(hitter, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 4000, methods: ['cash'] })
    expect(await offeringThreads(made.offering.id)).toEqual([])
    expect(await eventThreads()).toEqual([])
    expect(await threadsOf(hitter)).toEqual([])
  })
})

describe('existing move and cancel system lines with an eager chat, read before any Chat list', () => {
  const lines = (threadId: string) => db.query<{ audience: string; recipient: string | null; kind: string }>(
    `SELECT audience, recipient_user_id AS recipient, update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY audience, recipient_user_id NULLS FIRST`, [threadId])

  it('a move with no confirmed booking posts no line at all (no recipients), notifies no one and creates no member', async () => {
    const coach = await makeProvider('Alex Rivera')
    const made = await makeSeries(coach, { capacity: 4 })
    const thread = (await offeringThreads(made.offering.id))[0].id
    await as(coach)('sessions.move', { sessionId: made.sessionIds[0], startTime: '19:30' })
    expect(await lines(thread)).toEqual([])
    expect((await members(thread)).map((m) => m.userId)).toEqual([coach.userId])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n).toBe(0)
    await as(coach)('sessions.cancel', { sessionId: made.sessionIds[0], reason: 'Rain' })
    expect(await lines(thread)).toEqual([])
  })

  it('a move and a cancel with one confirmed booking store the coach line and one line for that booker, who becomes a member without ever listing chats', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const made = await makeSeries(coach, { capacity: 4 })
    const thread = (await offeringThreads(made.offering.id))[0].id
    await as(maya)('bookings.create', { sessionId: made.sessionIds[0] })
    const noticesBefore = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    await as(coach)('sessions.move', { sessionId: made.sessionIds[0], startTime: '19:30' })
    expect(await lines(thread)).toEqual([{ audience: 'coach', recipient: null, kind: 'lesson_moved' }, { audience: 'others', recipient: maya.userId, kind: 'lesson_moved' }])
    expect((await members(thread)).map((m) => m.userId).sort()).toEqual([coach.userId, maya.userId].sort())
    const noticesAfterMove = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    await as(coach)('sessions.cancel', { sessionId: made.sessionIds[0], reason: 'Rain' })
    expect((await lines(thread)).map((l) => `${l.audience}:${l.kind}`).sort()).toEqual(['coach:lesson_cancelled', 'coach:lesson_moved', 'others:lesson_cancelled', 'others:lesson_moved'])
    const kinds = (await db.query<{ kind: string }>(`SELECT DISTINCT kind FROM notifications`)).map((n) => n.kind)
    expect(kinds.every((k) => !k.startsWith('message.'))).toBe(true)
    expect(noticesAfterMove).toBeGreaterThanOrEqual(noticesBefore)
  })

  it('a camp day cancelled before any sign-up posts no line at all (no registered adults)', async () => {
    const coach = await makeProvider('Alex Rivera')
    const id = await draftCamp(coach)
    await as(coach)('events.publish', { eventId: id })
    const thread = (await eventThreads(id))[0].id
    const detail = await as(coach)('events.get', { eventId: id })
    await as(coach)('events.cancelDay', { eventId: id, dayId: detail.days[1].id, reason: 'Rain' })
    expect(await lines(thread)).toEqual([])
    expect((await members(thread)).map((m) => m.userId)).toEqual([coach.userId])
  })
})
