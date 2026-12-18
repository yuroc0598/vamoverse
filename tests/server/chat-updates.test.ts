import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { CHAT_UPDATE_COPY, CHAT_UPDATE_KINDS, type ChatUpdateKind } from '@/lib/format'
import { newId } from '@/server/ids'
import { oneToOneThread, unreadCount } from '@/server/modules/messaging/messages'
import { postUpdate, renderUpdate, type PostUpdateInput } from '@/server/modules/messaging/updates'
import { postBookingMovedUpdate } from '@/server/modules/bookings/booking-updates'
import { UPDATE_VISIBLE_SQL } from '@/server/modules/messaging/visibility'
import { resetDb } from '../helpers/db'
import { identityLeaks } from '../helpers/mentions'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

interface World { coach: ProviderActor; maya: Actor; sam: Actor; outsider: Actor; direct: string; group: string }

async function world(): Promise<World> {
  const coach = await makeProvider('Alex Rivera')
  const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
  const [maya, sam, outsider] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Out')])
  await as(maya)('bookings.create', { sessionId })
  await as(sam)('bookings.create', { sessionId })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  await as(coach)('messages.send', { threadId: direct, body: 'Welcome Maya' })
  const group = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
  await as(coach)('messages.send', { threadId: group, body: 'Welcome all' })
  await as(maya)('messages.threads', {})
  await as(sam)('messages.threads', {})
  return { coach, maya, sam, outsider, direct, group }
}

const directMoved = (w: World, transition: string): PostUpdateInput => ({
  kind: 'booking_moved', eventKey: `booking_moved:bkg_1:${transition}`, actor: 'coach',
  target: { direct: { providerId: w.coach.providerId, familyUserId: w.maya.userId } },
  params: { item: 'Leo’s private lesson', coach: 'Alex', from: '5 PM', to: '6 PM', day: 'Thu, Dec 3', date: ' Thu, Dec 3', mine: 'Leo’s lesson' }, subject: { type: 'booking', id: 'bkg_1' },
})
const groupMoved = (w: World, transition: string): PostUpdateInput => ({
  kind: 'lesson_moved', eventKey: `lesson_moved:ses_1:${transition}`, actor: 'coach', target: { conversationId: w.group }, recipients: 'all',
  params: { coach: 'Alex', title: 'Clinic', day: 'Wed', from: '3:30 PM', to: '4:30 PM' }, subject: { type: 'session', id: 'ses_1' },
})

const rows = (conversationId: string) => db.query<{ audience: string; recipient: string | null; body: string; title: string; key: string }>(
  `SELECT audience, recipient_user_id AS recipient, body, title, event_key AS key FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY created_at, audience`, [conversationId])
const seenBy = async (who: Actor, threadId: string) => (await as(who)('messages.read', { threadId })).messages.filter((m) => m.update)

describe('the typed writer', () => {
  it('family side of a group move uses the kid possessive weekday group with no from and no date', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, audience: 'juniors' })
    const dave = await makeUser('Dave Kim')
    const noahId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noahId], method: 'venmo' }) as unknown as { booking: { id: string } }
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const [sess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const lite = { id: booked.booking.id, providerId: coach.providerId, playerId: noahId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const session = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'group' as const, title: 'Clinic', startsAt: sess.startsAt, timezone: sess.timezone }
    const from = new Date(new Date(sess.startsAt).getTime() - 3600_000)
    expect(await postBookingMovedUpdate(db, lite, session, from)).toBe(true)
    const bodies = await db.query<{ audience: string; body: string }>(
      `SELECT audience, body FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_moved' ORDER BY created_at`, [threadId])
    const at = new Date(sess.startsAt)
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: sess.timezone, weekday: 'long' }).format(at)
    const time = new Intl.DateTimeFormat('en-US', { timeZone: sess.timezone, hour: 'numeric', minute: '2-digit' }).format(at).replace(/[ ‪‬]/g, ' ').replace(':00 ', ' ')
    const fromTime = new Intl.DateTimeFormat('en-US', { timeZone: sess.timezone, hour: 'numeric', minute: '2-digit' }).format(from).replace(/[ ‪‬]/g, ' ').replace(':00 ', ' ')
    const fromShort = fromTime.slice(-2) === time.slice(-2) ? fromTime.slice(0, -3) : fromTime
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toMatchObject({ audience: 'others', body: `Alex moved Noah’s ${weekday} group from ${fromShort} to ${time}.` })
    expect(bodies[0].body).toMatch(/^You moved Clinic from .* to .* on .*\.$/)
  })

  it('a cross-day private move never doubles the date on either side', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private lesson' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const threadId = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
    const [sess] = await db.query<{ startsAt: Date }>(`SELECT s.starts_at AS "startsAt" FROM sessions s WHERE s.id = $1`, [sessionId])
    const later = new Date(new Date(sess.startsAt).getTime() + 2 * 86_400_000).toISOString().slice(0, 10)
    await as(coach)('sessions.move', { sessionId, date: later, startTime: '12:00' })
    const bodies = await db.query<{ audience: string; body: string }>(
      `SELECT audience, body FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_moved' ORDER BY created_at`, [threadId])
    expect(bodies).toHaveLength(2)
    const family = bodies.find((b) => b.audience === 'others')!.body
    expect(family).toMatch(/^Alex moved your lesson from .* to \d{1,2}(:\d{2})? (AM|PM) \w+, \w+ \d{1,2}\.$/)
    expect(family).not.toMatch(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun).*\1/)
    const side = bodies.find((b) => b.audience === 'coach')!.body
    expect(side).toMatch(/^You moved .* from .* to \d{1,2}(:\d{2})? (AM|PM) on \w+, \w+ \d{1,2}\.$/)
  })

  it('an unanswered move carries OK / Can\u2019t make it answer actions for the asked viewer, parent or self', async () => {
    const setup = async (junior: boolean) => {
      const coach = await makeProvider('Alex Rivera')
      if (junior) await verifySafety(coach)
      const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private lesson', ...(junior ? { audience: 'juniors' } : {}) })
      const dave = await makeUser('Dave Kim')
      const player = junior
        ? (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
        : null
      const booked = await as(dave)('bookings.create', { sessionId, ...(player ? { playerIds: [player] } : {}), method: 'venmo' }) as unknown as { booking: { id: string } }
      const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
      await as(coach)('sessions.move', { sessionId, startTime: '15:00' })
      return { coach, dave, threadId, bookingId: booked.booking.id }
    }
    for (const junior of [true, false]) {
      const { dave, threadId, bookingId } = await setup(junior)
      const inline = (await as(dave)('messages.read', { threadId })).messages.filter((m) => m.update).map((m) => m.update!)
      const moved = inline.find((u) => u.kind === 'booking_moved')!
      expect(moved.bookingId).toBe(bookingId)
      expect(moved.action).toEqual({ label: 'OK', path: null })
      expect(moved.secondAction).toEqual({ label: 'Can\u2019t make it', path: null })
      const recap = await as(dave)('messages.threadEvents', { threadId }) as unknown as {
        recap: { kind: string; action: unknown; secondAction: unknown; bookingId: string }[] }
      const child = recap.recap.find((r) => r.kind === 'booking_moved')!
      expect(child.bookingId).toBe(bookingId)
      expect(child.action).toEqual({ label: 'OK', path: null })
      expect(child.secondAction).toEqual({ label: 'Can\u2019t make it', path: null })
      await as(dave)('bookings.moveAnswer', { bookingId, answer: 'ok' })
      const after = (await as(dave)('messages.read', { threadId })).messages.filter((m) => m.update).map((m) => m.update!)
      expect(after.find((u) => u.kind === 'booking_moved')!.action).toEqual({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
    }
  })

  it('posts one row per audience in a direct thread, each bound to its own recipient, with the actor choosing wording only', async () => {
    const w = await world()
    expect(await postUpdate(db, directMoved(w, 't1'))).toEqual({ posted: ['coach', 'others'], skipped: null })
    const [coachRow, familyRow] = await rows(w.direct)
    expect([coachRow.audience, coachRow.recipient]).toEqual(['coach', w.coach.userId])
    expect([familyRow.audience, familyRow.recipient]).toEqual(['others', w.maya.userId])
    expect(coachRow.body).toBe('You moved Leo’s private lesson from 5 PM to 6 PM on Thu, Dec 3.')
    expect(familyRow.body).toBe('Alex moved Leo’s lesson from 5 PM to 6 PM Thu, Dec 3.')
    expect([coachRow.title, familyRow.title]).toEqual(['Lesson moved', 'Lesson moved'])
    await postUpdate(db, { ...directMoved(w, 'titled'), eventKey: 'booking_moved:bkg_1:titled',
      params: { ...directMoved(w, 'titled').params, headline: 'Thu lesson moved' } })
    expect((await rows(w.direct)).slice(2).map((r) => r.title)).toEqual(['Thu lesson moved', 'Thu lesson moved'])
    const confirmed = (actor: 'coach' | 'family' | 'system') => renderUpdate('booking_confirmed', actor, { family: 'Dave', item: 'Leo’s private lesson', coach: 'Alex', when: 'Thu 5 PM' })
    expect(confirmed('family')).toMatchObject({ coach: 'Dave booked Leo’s private lesson for Thu 5 PM.', others: 'You booked Leo’s private lesson with Alex for Thu 5 PM.' })
    expect(confirmed('coach').others).toBe('Leo’s private lesson with Alex is booked for Thu 5 PM.')
    expect(confirmed('system').coach).toBe(confirmed('family').coach)
    const before = await rows(w.direct)
    await postUpdate(db, { ...directMoved(w, 't9'), kind: 'booking_confirmed', eventKey: 'booking_confirmed:bkg_1:t9', actor: 'family', params: { family: 'Maya', item: 'a private lesson', coach: 'Alex', when: 'Thu 5 PM' } })
    expect((await rows(w.direct)).length - before.length).toBe(2)
  })

  it('posts a group update once per audience with no recipient', async () => {
    const w = await world()
    expect(await postUpdate(db, groupMoved(w, 't1'))).toEqual({ posted: ['coach', 'others'], skipped: null })
    const stored = await rows(w.group)
    expect(stored.map((r) => [r.audience, r.recipient])).toEqual([['coach', null], ['others', null]])
    expect(stored.map((r) => r.body)).toEqual(['You moved Wed’s Clinic from 3:30 PM to 4:30 PM.', 'Alex moved Wed’s Clinic from 3:30 PM to 4:30 PM.'])
  })

  it('is idempotent per transition: retries add nothing, A→B→A→B is three distinct transitions', async () => {
    const w = await world()
    for (const t of ['t1', 't2', 't3']) {
      expect((await postUpdate(db, directMoved(w, t))).posted).toEqual(['coach', 'others'])
      expect((await postUpdate(db, directMoved(w, t))).posted).toEqual([])
    }
    expect(await rows(w.direct)).toHaveLength(6)
    for (const t of ['t1', 't2', 't3']) expect((await postUpdate(db, directMoved(w, t))).posted).toEqual([])
    expect(await rows(w.direct)).toHaveLength(6)
    expect(new Set((await rows(w.direct)).map((r) => r.key)).size).toBe(3)
    expect((await postUpdate(db, groupMoved(w, 'x1'))).posted).toHaveLength(2)
    expect((await postUpdate(db, groupMoved(w, 'x1'))).posted).toEqual([])
  })

  it('rejects the wrong thread type at the write boundary: direct to group, group to direct, pair, payment in a group', async () => {
    const w = await world()
    await expect(postUpdate(db, { ...directMoved(w, 't1'), target: { conversationId: w.group } })).rejects.toThrow(/cannot target a group thread/)
    await expect(postUpdate(db, { ...groupMoved(w, 't1'), target: { direct: { providerId: w.coach.providerId, familyUserId: w.maya.userId } } })).rejects.toThrow(/cannot target a direct thread/)
    await expect(postUpdate(db, { ...groupMoved(w, 't1'), target: { conversationId: w.direct } })).rejects.toThrow(/cannot target a direct thread/)
    const pair = await oneToOneThread(db, w.maya.userId, w.sam.userId)
    await expect(postUpdate(db, { ...groupMoved(w, 't1'), target: { conversationId: pair } })).rejects.toThrow(/cannot target a pair thread/)
    await expect(postUpdate(db, { kind: 'payment_remind', eventKey: 'payment_remind:ord_1:r1', actor: 'coach', target: { conversationId: w.group },
      params: { family: 'Maya', item: 'Clinic', coach: 'Alex', amount: '$25' }, subject: { type: 'order', id: 'ord_1' } })).rejects.toThrow(/cannot target a group thread/)
    expect(await rows(w.group)).toEqual([])
    expect(await rows(pair)).toEqual([])
  })

  it('rejects bad input: actors, missing or extra params, bad event keys, money or kid details in groups', async () => {
    const w = await world()
    await expect(postUpdate(db, { ...directMoved(w, 't1'), actor: 'family' })).rejects.toThrow(/cannot be posted by family/)
    await expect(postUpdate(db, { ...directMoved(w, 't1'), params: { item: 'x' } })).rejects.toThrow(/needs coach/)
    await expect(postUpdate(db, { ...directMoved(w, 't1'), params: { ...directMoved(w, 't1').params, surprise: 'x' } })).rejects.toThrow(/does not take surprise/)
    await expect(postUpdate(db, { ...directMoved(w, 't1'), eventKey: 'oops' })).rejects.toThrow(/eventKey/)
    await expect(postUpdate(db, { ...directMoved(w, 't1'), eventKey: 'invite:bkg_1:t1' })).rejects.toThrow(/eventKey/)
    for (const extra of [{ kid: 'Leo' } as Record<string, string>, { family: 'Dave' }, { amount: '$25' }, { item: 'x' }, { method: 'Venmo' }]) {
      await expect(postUpdate(db, { ...groupMoved(w, 't1'), params: { ...groupMoved(w, 't1').params, ...extra } })).rejects.toThrow()
    }
    await expect(postUpdate(db, { ...groupMoved(w, 't1'), params: { ...groupMoved(w, 't1').params, title: 'Pay $25 now' } })).rejects.toThrow(/cannot carry money/)
    expect(await db.query(`SELECT 1 FROM messages WHERE kind = 'update'`)).toEqual([])
  })

  it('posts nothing when there is no thread, no active member, or the pair is blocked, and never creates or reopens a thread', async () => {
    const w = await world()
    const lone = await makeUser('Lone Family')
    const before = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n
    expect(await postUpdate(db, { ...directMoved(w, 't1'), target: { direct: { providerId: w.coach.providerId, familyUserId: lone.userId } } })).toEqual({ posted: [], skipped: 'no_thread' })
    expect(await postUpdate(db, { ...groupMoved(w, 't1'), target: { conversationId: 'cnv_missing' } })).toEqual({ posted: [], skipped: 'no_thread' })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n).toBe(before)

    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.direct, w.maya.userId])
    expect(await postUpdate(db, directMoved(w, 't1'))).toEqual({ posted: ['coach'], skipped: null })
    expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [w.direct, w.maya.userId]))).toEqual([])
    await db.query(`UPDATE conversation_members SET left_at = NULL WHERE conversation_id = $1 AND user_id = $2`, [w.direct, w.maya.userId])

    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    expect(await postUpdate(db, directMoved(w, 't2'))).toEqual({ posted: [], skipped: 'blocked' })
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1`, [w.coach.providerId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.maya.userId, w.coach.userId])
    expect(await postUpdate(db, directMoved(w, 't3'))).toEqual({ posted: [], skipped: 'blocked' })
    expect((await rows(w.direct)).map((r) => r.key)).toEqual(['booking_moved:bkg_1:t1'])
  })

  it('is the only writer of update rows, and the database refuses malformed or crossed rows', async () => {
    const files: string[] = []
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(p)) files.push(p) } }
    walk(join(__dirname, '../../src'))
    const writers = files.filter((f) => /INSERT INTO messages[^`]*'update'/s.test(readFileSync(f, 'utf8')))
    expect(writers.map((f) => f.split('/src/')[1])).toEqual(['server/modules/messaging/updates.ts'])

    const w = await world()
    const base = { conversation: w.group, id: () => newId('msg') }
    const insert = (cols: string, vals: unknown[]) => db.query(`INSERT INTO messages (id, conversation_id, body, ${cols}) VALUES ($1, $2, 'x', ${vals.map((_, i) => `$${i + 3}`).join(', ')})`, [base.id(), base.conversation, ...vals])
    const ok = ['update', 'lesson_moved', 'others', 'k:1', 'Lesson moved', 'session', 'ses_1']
    await expect(insert('kind, update_kind, audience, event_key, title, subject_type, subject_id', ok)).resolves.toBeDefined()
    await expect(insert('kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id', ['update', 'lesson_moved', 'others', w.maya.userId, 'k:2', 'Lesson moved', 'session', 'ses_1'])).resolves.toBeDefined()
    await expect(insert('kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id', ['update', 'lesson_moved', 'coach', w.coach.userId, 'k:2b', 'Lesson moved', 'session', 'ses_1'])).rejects.toThrow()
    await expect(insert('kind, update_kind, audience, event_key, title, subject_type, subject_id', ['update', 'booking_moved', 'others', 'k:3', 'Lesson moved', 'booking', 'bkg_1'])).rejects.toThrow()
    await expect(insert('kind, update_kind, audience, event_key, title, subject_type', ['update', 'lesson_moved', 'others', 'k:4', 'Lesson moved', 'session'])).rejects.toThrow()
    await expect(insert('kind, sender_user_id, update_kind', ['text', w.maya.userId, 'lesson_moved'])).rejects.toThrow()
    await expect(insert('kind, update_kind, audience, event_key, title, subject_type, subject_id', ok)).rejects.toThrow()
  })

  it('has constant titles and group copy with no money or kid details', () => {
    for (const kind of CHAT_UPDATE_KINDS) {
      const def = CHAT_UPDATE_COPY[kind]
      expect(def.title).not.toMatch(/[{}$\d]/)
      if (def.scope === 'group') for (const line of [def.coach, def.others]) expect(JSON.stringify(line)).not.toMatch(/\$|\{(kid|family|amount|method|item)\}/)
    }
    const sample: Record<ChatUpdateKind, Record<string, string>> = {
      lesson_moved: { coach: 'Alex', title: 'Clinic', day: 'Wed', from: '3 PM', to: '4 PM' }, court_changed: { coach: 'Alex', title: 'Clinic', day: 'Wed', court: 'Court 2', place: 'Fremont' },
      lesson_cancelled: { coach: 'Alex', title: 'Clinic', day: 'Wed' }, camp_day_cancelled: { coach: 'Alex', title: 'Camp', day: 'Tue' },
      camp_day_plan: { coach: 'Alex', title: 'Camp', day: 'Wed', text: 'serves and point play' },
      booking_confirmed: {}, booking_moved: {}, booking_cancelled: {}, invite: {}, payment_remind: {}, payment_sent: {},
      payment_received: {}, dispute: {}, refund: {}, waitlist: {},
    }
    for (const kind of CHAT_UPDATE_KINDS.filter((k) => CHAT_UPDATE_COPY[k].scope === 'group')) {
      const out = renderUpdate(kind, 'coach', sample[kind])
      expect(`${out.coach} ${out.others}`).not.toMatch(/\$|\{|\}|Leo|Mia|Dave/)
    }
  })
})

describe('viewer-safe reads', () => {
  it('shows each side only its own direct updates and each audience only its own group update, with the generated title as preview', async () => {
    const w = await world()
    await postUpdate(db, directMoved(w, 't1'))
    await postUpdate(db, groupMoved(w, 't1'))
    const threads = await as(w.maya)('messages.threads', {})
    expect(threads.find((t) => t.id === w.direct)).toMatchObject({ lastMessage: 'Lesson moved', unread: 2 })
    expect(threads.find((t) => t.id === w.group)).toMatchObject({ lastMessage: 'Lesson moved', unread: 2 })
    expect(identityLeaks(JSON.parse(JSON.stringify(threads)), { names: ['Leo', 'Leo Cruz'], ids: [] }, [])).toEqual([])
    expect(JSON.stringify(threads)).not.toMatch(/Can I make it|PM/)
    expect((await seenBy(w.coach, w.direct)).map((m) => m.body)).toEqual(['You moved Leo’s private lesson from 5 PM to 6 PM on Thu, Dec 3.'])
    const mayaSees = await seenBy(w.maya, w.direct)
    expect(mayaSees.map((m) => m.body)).toEqual(['Alex moved Leo’s lesson from 5 PM to 6 PM Thu, Dec 3.'])
    expect((await seenBy(w.coach, w.group)).map((m) => m.body)).toEqual(['You moved Wed’s Clinic from 3:30 PM to 4:30 PM.'])
    expect((await seenBy(w.sam, w.group)).map((m) => m.body)).toEqual(['Alex moved Wed’s Clinic from 3:30 PM to 4:30 PM.'])
    expect(mayaSees[0]).toMatchObject({ kind: 'system', mine: false, senderName: '', senderUsername: null, senderPhotoUrl: null, update: { kind: 'booking_moved', title: 'Lesson moved', action: { label: 'View booking', path: '/sessions' } } })
    await expect(as(w.outsider)('messages.read', { threadId: w.direct })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('applies the rule in SQL for any viewer, including a provider-blocked viewer before sync and a third user', async () => {
    const w = await world()
    await postUpdate(db, directMoved(w, 't1'))
    await postUpdate(db, groupMoved(w, 't1'))
    const visibleTo = async (viewer: Actor, thread: string) => (await db.query<{ audience: string }>(
      `SELECT m.audience FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id
       WHERE m.conversation_id = $1 AND m.kind = 'update' AND ${UPDATE_VISIBLE_SQL('m', '$2', 'c', 'pr')} ORDER BY m.audience`, [thread, viewer.userId])).map((r) => r.audience)
    expect(await visibleTo(w.coach, w.group)).toEqual(['coach'])
    expect(await visibleTo(w.sam, w.group)).toEqual(['others'])
    expect(await visibleTo(w.outsider, w.direct)).toEqual([])
    expect(await visibleTo(w.sam, w.direct)).toEqual([])
    expect(await visibleTo(w.maya, w.direct)).toEqual(['others'])
    const unreadBefore = await unreadCount(db, w.sam.userId)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    expect(await visibleTo(w.sam, w.group)).toEqual([])
    expect(await unreadCount(db, w.sam.userId)).toBe(unreadBefore - 1)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.sam.userId, w.maya.userId])
    await db.query(`DELETE FROM provider_blocks WHERE user_id = $1`, [w.sam.userId])
    expect(await visibleTo(w.sam, w.group)).toEqual(['others'])
  })

  it('leaves no trace of an update the viewer cannot see: preview, timestamp, order, unread, badge, hide and reappear, and the 200-message window', async () => {
    const w = await world()
    const snapshot = async (who: Actor) => ({
      threads: (await as(who)('messages.threads', {})).map((t) => [t.id, t.lastMessage, t.unread, t.lastMessageAt?.toISOString() ?? null]),
      badge: await unreadCount(db, who.userId),
    })
    const hiddenFromMaya = async (n: number) => {
      for (let i = 0; i < n; i++) {
        await db.query(`INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id)
          VALUES ($1, $2, 'coach only', 'update', 'booking_moved', 'coach', $3, $4, 'Lesson moved', 'booking', 'bkg_1')`, [newId('msg'), w.direct, w.coach.userId, `booking_moved:bkg_1:h${i}`])
      }
    }
    const before = await snapshot(w.maya)
    await hiddenFromMaya(300)
    expect(await snapshot(w.maya)).toEqual(before)
    expect((await as(w.maya)('messages.read', { threadId: w.direct })).messages.map((m) => m.body)).toEqual(['Welcome Maya'])
    expect((await as(w.coach)('messages.read', { threadId: w.direct })).messages.filter((m) => m.update)).toHaveLength(200)

    await as(w.maya)('messages.hide', { threadId: w.direct })
    expect((await as(w.maya)('messages.threads', {})).map((t) => t.id)).not.toContain(w.direct)
    await hiddenFromMaya(0)
    await db.query(`INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id)
      VALUES ($1, $2, 'coach only', 'update', 'booking_moved', 'coach', $3, 'booking_moved:bkg_1:late', 'Lesson moved', 'booking', 'bkg_1')`, [newId('msg'), w.direct, w.coach.userId])
    expect((await as(w.maya)('messages.threads', {})).map((t) => t.id)).not.toContain(w.direct)
    await postUpdate(db, directMoved(w, 'visible'))
    expect((await as(w.maya)('messages.threads', {})).map((t) => t.id)).toContain(w.direct)
  })

  it('sorts a thread to the top only for the side that can see its update, without bumping the shared timestamp', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.group, body: 'later text' })
    const shared = (await db.query<{ at: Date }>(`SELECT last_message_at AS at FROM conversations WHERE id = $1`, [w.direct]))[0].at
    await postUpdate(db, { ...directMoved(w, 'sort'), actor: 'coach' })
    expect((await db.query<{ at: Date }>(`SELECT last_message_at AS at FROM conversations WHERE id = $1`, [w.direct]))[0].at).toEqual(shared)
    expect((await as(w.maya)('messages.threads', {}))[0].id).toBe(w.direct)
    expect((await as(w.coach)('messages.threads', {}))[0].id).toBe(w.direct)
  })

  it('takes the preview and its time from the same latest row the viewer can see, ignoring the stored conversation timestamp and updates they cannot see', async () => {
    const w = await world()
    await db.query(`UPDATE conversations SET last_message_at = now() - interval '5 days' WHERE id = $1`, [w.direct])
    await db.query(`UPDATE conversations SET last_message_at = now() - interval '1 day' WHERE id = $1`, [w.group])
    const text = async (id: string) => (await db.query<{ at: Date }>(`SELECT created_at AS at FROM messages WHERE conversation_id = $1 AND kind = 'text' ORDER BY created_at DESC, id DESC LIMIT 1`, [id]))[0].at
    const mayaList = async () => (await as(w.maya)('messages.threads', {}))
    let list = await mayaList()
    expect(list.map((t) => t.id)).toEqual([w.group, w.direct])
    expect(list.find((t) => t.id === w.direct)).toMatchObject({ lastMessage: 'Welcome Maya', lastMessageAt: await text(w.direct), lastMessageMine: false })
    expect(list.find((t) => t.id === w.group)).toMatchObject({ lastMessage: 'Welcome all', lastMessageAt: await text(w.group), lastMessageMine: false })
    await db.query(`INSERT INTO messages (id, conversation_id, body, kind, update_kind, audience, recipient_user_id, event_key, title, subject_type, subject_id)
      VALUES ($1, $2, 'coach only', 'update', 'booking_moved', 'coach', $3, 'booking_moved:bkg_1:hidden', 'Lesson moved', 'booking', 'bkg_1')`, [newId('msg'), w.direct, w.coach.userId])
    list = await mayaList()
    expect(list.map((t) => t.id)).toEqual([w.group, w.direct])
    expect(list.find((t) => t.id === w.direct)).toMatchObject({ lastMessage: 'Welcome Maya', lastMessageAt: await text(w.direct) })
    await postUpdate(db, directMoved(w, 'visible'))
    const seen = (await db.query<{ at: Date }>(`SELECT created_at AS at FROM messages WHERE conversation_id = $1 AND kind = 'update' AND recipient_user_id = $2`, [w.direct, w.maya.userId]))[0].at
    list = await mayaList()
    expect(list.map((t) => t.id)).toEqual([w.direct, w.group])
    expect(list[0]).toMatchObject({ lastMessage: 'Lesson moved', lastMessageAt: seen, lastMessageMine: false })
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'Works for me' })
    expect((await mayaList())[0]).toMatchObject({ id: w.direct, lastMessage: 'Works for me', lastMessageMine: true, lastMessageAt: await text(w.direct) })
  })

  it('counts a visible update as unread for its viewer only, and muted chats stay out of the badge', async () => {
    const w = await world()
    await as(w.maya)('messages.read', { threadId: w.direct })
    await as(w.coach)('messages.read', { threadId: w.direct })
    const base = { maya: await unreadCount(db, w.maya.userId), coach: await unreadCount(db, w.coach.userId) }
    await postUpdate(db, directMoved(w, 'u1'))
    expect(await unreadCount(db, w.maya.userId)).toBe(base.maya + 1)
    expect(await unreadCount(db, w.coach.userId)).toBe(base.coach + 1)
    await as(w.maya)('messages.mute', { threadId: w.direct, muted: true })
    expect(await unreadCount(db, w.maya.userId)).toBe(base.maya)
    await as(w.maya)('messages.read', { threadId: w.direct })
    expect((await as(w.maya)('messages.threads', {})).find((t) => t.id === w.direct)?.unread).toBe(0)
  })
})

describe('welcome line and pair threads are untouched', () => {
  it('writes the connection welcome exactly once and keeps updates out of pair threads', async () => {
    const findable = async (name: string) => { const who = await makeUser(name); await as(who)('account.update', { findVisibility: 'everyone' }); return who }
    const [maya, dana] = [await findable('Maya Lee'), await findable('Dana Cruz')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    const { threadId } = await as(dana)('connections.accept', { requestId })
    const welcome = () => db.query(`SELECT 1 FROM messages WHERE conversation_id = $1 AND kind = 'system' AND system_kind = 'connected'`, [threadId])
    expect(await welcome()).toHaveLength(1)
    expect(await as(dana)('messages.start', { userId: maya.userId })).toMatchObject({ threadId })
    expect(await welcome()).toHaveLength(1)
    const coach = await makeProvider('Alex Rivera')
    await expect(postUpdate(db, { kind: 'lesson_moved', eventKey: 'lesson_moved:ses_1:t1', actor: 'coach', target: { conversationId: threadId }, recipients: 'all',
      params: { coach: 'Alex', title: 'Clinic', day: 'Wed', from: '3 PM', to: '4 PM' }, subject: { type: 'session', id: 'ses_1' } })).rejects.toThrow(/pair/)
    expect(await db.query(`SELECT 1 FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId])).toEqual([])
    expect(coach.providerId).toBeTruthy()
  })
})

describe('corrections to the dormant core', () => {
  it('excludes provider-blocked members from the group audience before sync; unblocking exposes nothing', async () => {
    const w = await world()
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2), ($1, $3)`, [w.coach.providerId, w.maya.userId, w.sam.userId])
    expect(await postUpdate(db, groupMoved(w, 'blocked-only'))).toEqual({ posted: ['coach'], skipped: null })
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1`, [w.coach.providerId])
    expect((await rows(w.group)).map((r) => r.audience)).toEqual(['coach'])
    expect(await seenBy(w.maya, w.group)).toEqual([])
    expect(await seenBy(w.sam, w.group)).toEqual([])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    expect(await postUpdate(db, groupMoved(w, 'mixed'))).toEqual({ posted: ['coach', 'others'], skipped: null })
  })

  it('bounds values and bodies, binds the event key to the subject, and keeps control characters out', async () => {
    const w = await world()
    const base = groupMoved(w, 't1')
    await expect(postUpdate(db, { ...base, params: { ...base.params, title: 'x'.repeat(161) } })).rejects.toThrow(/unusable values for title/)
    await expect(postUpdate(db, { ...base, params: { ...base.params, title: 'Clinic\nPay me' } })).rejects.toThrow(/unusable values for title/)
    await expect(postUpdate(db, { ...base, params: { ...base.params, title: 'Clinic\u2028x' } })).rejects.toThrow(/unusable values/)
    await expect(postUpdate(db, { ...base, subject: { type: 'session', id: 'ses_2' } })).rejects.toThrow(/eventKey/)
    await expect(postUpdate(db, { ...base, subject: { type: 'session', id: 'ses 1' }, eventKey: 'lesson_moved:ses 1:t1' })).rejects.toThrow(/eventKey/)
    await expect(postUpdate(db, { ...base, params: { ...base.params, title: 123 as unknown as string } })).rejects.toThrow(/unusable values/)
    expect(await rows(w.group)).toEqual([])
    expect((await postUpdate(db, { ...base, params: { ...base.params, title: 'x'.repeat(160) } })).posted).toEqual(['coach', 'others'])
  })

  it('records that caller strings are not proven safe: only size, control characters and a currency symbol are checked', () => {
    const params = { coach: 'Alex', title: 'Leo Kim 25 USD', day: 'Wed', from: '3 PM', to: '4 PM' }
    expect(renderUpdate('lesson_moved', 'coach', params).others).toBe('Alex moved Wed’s Leo Kim 25 USD from 3 PM to 4 PM.')
    expect(() => renderUpdate('lesson_moved', 'coach', { ...params, title: 'Pay $25' })).toThrow(/cannot carry money/)
  })

  it('has no free-text slot: a coach reason or plan is not a parameter of any generated line', () => {
    const base = { coach: 'Alex', title: 'Clinic', day: 'Wed' }
    for (const kind of ['lesson_cancelled', 'camp_day_cancelled'] as const) {
      expect(() => renderUpdate(kind, 'coach', { ...base, reason: ' because of rain' })).toThrow(/does not take reason/)
      expect(() => renderUpdate(kind, 'coach', { ...base, plan: 'serves' })).toThrow(/does not take plan/)
    }
  })
})

describe('known limitations of the dormant core, reproduced on synthetic data', () => {
  it('LIMITATION never-synced members: a group whose members have no membership rows yet loses the others notice for good', async () => {
    const w = await world()
    await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id IN ($2, $3)`, [w.group, w.maya.userId, w.sam.userId])
    expect(await postUpdate(db, groupMoved(w, 'never-synced'))).toEqual({ posted: ['coach'], skipped: null })
    await as(w.maya)('messages.threads', {})
    await as(w.sam)('messages.threads', {})
    expect((await rows(w.group)).map((r) => r.audience)).toEqual(['coach'])
    expect(await seenBy(w.maya, w.group)).toEqual([])
    expect(await seenBy(w.sam, w.group)).toEqual([])
  })

  it('LIMITATION lapsed but unsynced member: the stale membership row counts an update as unread until sync removes them', async () => {
    const w = await world()
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id IN (SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1)`, [w.sam.userId])
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [w.sam.userId])
    await postUpdate(db, groupMoved(w, 'lapsed'))
    const stale = await unreadCount(db, w.sam.userId)
    await as(w.sam)('messages.threads', {})
    const synced = await unreadCount(db, w.sam.userId)
    expect(stale).toBeGreaterThan(synced)
    expect(synced).toBe(0)
  })

  it('LIMITATION provisional shape: an update reads as kind system with system null and an update object, and the acting side counts its own row as unread', async () => {
    const w = await world()
    await as(w.coach)('messages.read', { threadId: w.direct })
    const before = await unreadCount(db, w.coach.userId)
    await postUpdate(db, directMoved(w, 'own'))
    expect(await unreadCount(db, w.coach.userId)).toBe(before + 1)
    const item = (await seenBy(w.coach, w.direct))[0]
    expect([item.kind, item.system, item.update?.kind]).toEqual(['system', null, 'booking_moved'])
  })
})
