import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { getCommand } from '@/server/commands/run'
import { db, type Db } from '@/server/db'
import { loadConvo } from '@/server/modules/messaging/messages'
import { groupReportStanding, reportGroupConversation } from '@/server/modules/messaging/reports'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(async () => {
  vi.stubEnv('VAMO_REPORT_V3', '0')
  await resetDb()
  process.env.ADULT_GROUPS_ENABLED = '1'
})
afterEach(() => { delete process.env.ADULT_GROUPS_ENABLED; vi.unstubAllEnvs() })

const connect = async (a: Actor, b: Actor) => {
  const [lo, hi] = a.userId < b.userId ? [a.userId, b.userId] : [b.userId, a.userId]
  await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
}

const read = (who: Actor, threadId: string) => as(who)('messages.members', { threadId })
const report = (who: Actor, threadId: string, reason: string = 'spam') => as(who)('messages.reportGroup', { threadId, reason } as never)
const groupRows = () => db.query<{ reporter_user_id: string; reported_user_id: string | null; provider_id: string | null; conversation_id: string | null; target_type: string; reason: string }>(
  `SELECT reporter_user_id, reported_user_id, provider_id, conversation_id, target_type, reason FROM message_reports WHERE target_type = 'group_conversation' ORDER BY created_at, id`)
const memberRow = (threadId: string, who: Actor) => db.query<{ left_at: Date | null; left_by_sync: boolean }>(
  `SELECT left_at, left_by_sync FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, who.userId])

const BUSINESS = ['conversation_members', 'user_blocks', 'provider_blocks', 'messages', 'notifications', 'message_reports']
async function snapshot(): Promise<string> {
  const present = new Set((await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).map((r) => r.table_name))
  const out: Record<string, unknown> = {}
  for (const table of BUSINESS.filter((t) => present.has(t) && t !== 'message_reports')) {
    out[table] = await db.query(`SELECT * FROM ${table} ORDER BY 1, 2`)
  }
  return JSON.stringify(out)
}

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, nina, stranger] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Nina Host'), makeUser('Rae Outsider')])
  const today = todayIn('America/Los_Angeles')
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(today, 2))], endDate: addDays(today, 30), startTime: '18:00',
  })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const offering = (await as(coach)('messages.start', { sessionId: series.sessionIds[0] })).threadId as string
  const start = addDays(today, 14)
  const created = await as(coach)('events.create', {
    title: 'Camp', audience: 'adults', methods: [], capacity: 10,
    schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: created.event.id })
  const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
  await as(maya)('events.register', { eventId: created.event.id, optionId, playerId: maya.playerId, photoConsent: true, waiver: null } as never)
  await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ($1, $2, $3, 'cohost', 'accepted')`, [newId('eho'), created.event.id, nina.userId])
  const event = (await as(coach)('messages.start', { eventId: created.event.id })).threadId as string
  const group = (await as(coach)('groups.create', { name: 'Drill crew', playerIds: [maya.playerId!] })).threadId as string
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId as string
  const owner = await makeUser('Dana Owner')
  const [ava, ben] = [await makeUser('Ava Park'), await makeUser('Ben Stone')]
  for (const p of [ava, ben]) await connect(owner, p)
  const adult = (await as(owner)('messages.newGroup', { requestId: 'req-group-report-0001', name: 'Saturday crew', userIds: [ava.userId, ben.userId] } as never)).threadId as string
  for (const who of [maya, sam]) await read(who, offering)
  await read(maya, event)
  await read(nina, event)
  await read(maya, group)
  await read(ava, adult)
  await read(owner, adult)
  return { coach, maya, sam, olive, nina, stranger, series, offering, event, group, direct, owner, ava, ben, adult, eventId: created.event.id as string }
}

type W = Awaited<ReturnType<typeof world>>
const kinds = (w: W) => [['offering', w.offering, w.maya], ['event', w.event, w.maya], ['group', w.group, w.maya], ['adult_group', w.adult, w.ava]] as const

describe('messages.reportGroup: who may report and what is written', () => {
  it('saves one group report per thread kind for an eligible member, with no person target', async () => {
    const w = await world()
    for (const [kind, threadId, who] of kinds(w)) {
      expect(await report(who, threadId, kind === 'adult_group' ? 'other' : 'harassment')).toEqual({ reported: true, alreadyReported: false })
    }
    const rows = await groupRows()
    expect(rows).toHaveLength(4)
    for (const row of rows) expect(row).toMatchObject({ target_type: 'group_conversation', reported_user_id: null })
    const byThread = new Map(rows.map((r) => [r.conversation_id, r]))
    expect(byThread.get(w.offering)).toMatchObject({ reporter_user_id: w.maya.userId, provider_id: w.coach.providerId, reason: 'harassment' })
    expect(byThread.get(w.event)).toMatchObject({ provider_id: w.coach.providerId })
    expect(byThread.get(w.group)).toMatchObject({ provider_id: w.coach.providerId })
    expect(byThread.get(w.adult)).toMatchObject({ reporter_user_id: w.ava.userId, provider_id: null, reason: 'other' })
  })

  it('writes nothing but the report row: no block, no membership change, no message, no notification', async () => {
    const w = await world()
    const before = await snapshot()
    for (const [, threadId, who] of kinds(w)) await report(who, threadId, 'spam')
    expect(await snapshot()).toBe(before)
    expect((await groupRows()).length).toBe(4)
  })

  it('keeps one report per reporter and group, the first reason, and answers a repeat as already reported', async () => {
    const w = await world()
    expect(await report(w.maya, w.offering, 'spam')).toEqual({ reported: true, alreadyReported: false })
    expect(await report(w.maya, w.offering, 'spam')).toEqual({ reported: true, alreadyReported: true })
    expect(await report(w.maya, w.offering, 'harassment')).toEqual({ reported: true, alreadyReported: true })
    expect(await groupRows()).toMatchObject([{ reason: 'spam' }])
    expect(await report(w.sam, w.offering, 'other')).toEqual({ reported: true, alreadyReported: false })
    expect(await groupRows()).toHaveLength(2)
  })

  it('refuses the group admin: the coach, an accepted event host and the adult group owner', async () => {
    const w = await world()
    const admin = { code: 'forbidden', status: 403, details: { reason: 'group_admin' } }
    await expect(report(w.coach, w.offering)).rejects.toMatchObject(admin)
    await expect(report(w.coach, w.event)).rejects.toMatchObject(admin)
    await expect(report(w.coach, w.group)).rejects.toMatchObject(admin)
    await expect(report(w.nina, w.event)).rejects.toMatchObject(admin)
    await expect(report(w.owner, w.adult)).rejects.toMatchObject(admin)
    expect(await groupRows()).toHaveLength(0)
  })

  it('refuses a 1:1 chat for its members, and the 1:1 report no longer blocks', async () => {
    const w = await world()
    await expect(report(w.maya, w.direct)).rejects.toMatchObject({ code: 'bad_request', status: 400, details: { reason: 'not_group' } })
    await expect(report(w.coach, w.direct)).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'not_group' } })
    expect(await groupRows()).toHaveLength(0)
    expect(await as(w.coach)('messages.report', { threadId: w.direct, reason: 'Selling things' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT target_type, reported_user_id, reason FROM message_reports`)).toEqual([{ target_type: 'user', reported_user_id: w.maya.userId, reason: 'Selling things' }])
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM provider_blocks`)).toEqual([])
    await expect(as(w.coach)('messages.report', { threadId: w.offering })).rejects.toMatchObject({ code: 'bad_request' })
  })

  it('answers non-members, left members, archived and unknown threads with the same 404', async () => {
    const w = await world()
    const gone = { code: 'not_found', status: 404, message: 'Conversation not found.' }
    await expect(report(w.stranger, w.offering)).rejects.toMatchObject(gone)
    await expect(report(w.stranger, w.adult)).rejects.toMatchObject(gone)
    await expect(report(w.maya, 'cnv_does_not_exist')).rejects.toMatchObject(gone)
    await as(w.sam)('messages.leave', { threadId: w.offering }).catch(() => undefined)
    await db.query(`UPDATE conversation_members SET left_at = now(), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2`, [w.offering, w.sam.userId])
    await expect(report(w.sam, w.offering)).rejects.toMatchObject(gone)
    await db.query(`UPDATE conversations SET archived_at = now(), owner_user_id = NULL WHERE id = $1`, [w.adult])
    await expect(report(w.ava, w.adult)).rejects.toMatchObject(gone)
    expect(await groupRows()).toHaveLength(0)
  })

  it('refuses a stale active row that the sync would remove, without touching it', async () => {
    const w = await world()
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    expect(await memberRow(w.offering, w.sam)).toMatchObject([{ left_at: null }])
    const before = await snapshot()
    await expect(report(w.sam, w.offering)).rejects.toMatchObject({ code: 'not_found', status: 404 })
    expect(await snapshot()).toBe(before)
    expect(await groupRows()).toHaveLength(0)
  })

  it('refuses a qualifying caller who has no stored row, and never creates one', async () => {
    const w = await world()
    await as(w.olive)('bookings.create', { sessionId: w.series.sessionIds[0] })
    expect(await memberRow(w.offering, w.olive)).toHaveLength(0)
    await expect(report(w.olive, w.offering)).rejects.toMatchObject({ code: 'not_found' })
    expect(await memberRow(w.offering, w.olive)).toHaveLength(0)
    await read(w.olive, w.offering)
    expect(await memberRow(w.offering, w.olive)).toMatchObject([{ left_at: null }])
    expect(await report(w.olive, w.offering, 'other')).toEqual({ reported: true, alreadyReported: false })
  })

  it('refuses an inactive row that a read would reactivate, until an ordinary read restores it', async () => {
    const w = await world()
    await db.query(`UPDATE conversation_members SET left_at = now(), left_by_sync = true WHERE conversation_id = $1 AND user_id = $2`, [w.offering, w.maya.userId])
    await expect(report(w.maya, w.offering)).rejects.toMatchObject({ code: 'not_found' })
    expect(await memberRow(w.offering, w.maya)).toMatchObject([{ left_by_sync: true }])
    expect(await memberRow(w.offering, w.maya)).not.toMatchObject([{ left_at: null }])
    await read(w.maya, w.offering)
    expect(await memberRow(w.offering, w.maya)).toMatchObject([{ left_at: null }])
    expect(await report(w.maya, w.offering)).toEqual({ reported: true, alreadyReported: false })
  })

  it('lets eligibility win over a duplicate: a caller who reported and then lost eligibility is refused', async () => {
    const w = await world()
    expect(await report(w.sam, w.offering)).toEqual({ reported: true, alreadyReported: false })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    await expect(report(w.sam, w.offering)).rejects.toMatchObject({ code: 'not_found', status: 404 })
    expect(await report(w.ava, w.adult)).toEqual({ reported: true, alreadyReported: false })
    await db.query(`UPDATE conversations SET archived_at = now(), owner_user_id = NULL WHERE id = $1`, [w.adult])
    await expect(report(w.ava, w.adult)).rejects.toMatchObject({ code: 'not_found' })
    expect(await groupRows()).toHaveLength(2)
  })

  it('validates strictly: three reason codes, no free text, no extra keys, a thread id', async () => {
    const w = await world()
    for (const input of [{ threadId: w.offering, reason: 'Selling things' }, { threadId: w.offering, reason: 'something_else' }, { threadId: w.offering, reason: null },
      { threadId: w.offering }, { reason: 'spam' }, { threadId: w.offering, reason: 'spam', note: 'text' }, { threadId: w.offering, reason: 'spam', block: true }]) {
      await expect(as(w.maya)('messages.reportGroup', input as never)).rejects.toMatchObject({ code: 'bad_request', status: 400 })
    }
    expect(await groupRows()).toHaveLength(0)
  })
})

describe('the duplicate answer comes from one eligibility-gated statement', () => {
  it('says duplicate only while eligible: a reporter who loses eligibility is ineligible, not duplicate', async () => {
    const w = await world()
    const standing = async (who: Actor, threadId: string) => groupReportStanding(db, who, await loadConvo(db, threadId))
    expect(await standing(w.sam, w.offering)).toBe('eligible')
    await report(w.sam, w.offering)
    expect(await standing(w.sam, w.offering)).toBe('duplicate')
    expect(await standing(w.coach, w.offering)).toBe('ineligible')
    expect(await standing(w.maya, w.direct)).toBe('ineligible')
    expect(await standing(w.stranger, w.offering)).toBe('ineligible')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    expect(await standing(w.sam, w.offering)).toBe('ineligible')
    expect(await groupRows()).toHaveLength(1)
  })
})

describe('the two branches after a zero-row insert, forced deterministically', () => {
  const interfering = (after: () => Promise<void>): Db => {
    let fired = false
    return {
      query: async (text, params) => {
        const rows = await db.query(text, params)
        if (!fired && /INSERT INTO message_reports/.test(text) && rows.length === 0) {
          fired = true
          await after()
        }
        return rows as never
      },
    }
  }

  it('retries the insert when the conflicting report vanishes between the insert and the read', async () => {
    const w = await world()
    await report(w.sam, w.offering, 'spam')
    const racing = interfering(async () => { await db.query(`DELETE FROM message_reports WHERE reporter_user_id = $1`, [w.sam.userId]) })
    expect(await reportGroupConversation(racing, w.sam, w.offering, 'harassment')).toEqual({ reported: true, alreadyReported: false })
    expect(await groupRows()).toMatchObject([{ reason: 'harassment' }])
  })

  it('refuses when the caller loses eligibility between the insert and the read, although a report exists', async () => {
    const w = await world()
    await report(w.sam, w.offering, 'spam')
    const racing = interfering(async () => { await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId]) })
    await expect(reportGroupConversation(racing, w.sam, w.offering, 'spam')).rejects.toMatchObject({ code: 'not_found', status: 404 })
    expect(await groupRows()).toHaveLength(1)
  })

  it('answers duplicate when the conflict stands and the caller is still eligible', async () => {
    const w = await world()
    await report(w.sam, w.offering, 'spam')
    const calm = interfering(async () => undefined)
    expect(await reportGroupConversation(calm, w.sam, w.offering, 'other')).toEqual({ reported: true, alreadyReported: true })
    expect(await groupRows()).toMatchObject([{ reason: 'spam' }])
  })
})

describe('the registered command', () => {
  it('is a user command that mutates, schedules no delivery, and accepts exactly the three reasons', () => {
    const def = getCommand('messages.reportGroup')!
    expect(def).toMatchObject({ access: 'user', mutates: true, pumpsDelivery: false })
    expect(def.input.safeParse({ threadId: 't', reason: 'spam' }).success).toBe(true)
    expect(def.input.safeParse({ threadId: 't', reason: 'Spam' }).success).toBe(false)
    expect(def.input.safeParse({ threadId: 't', reason: 'spam', extra: 1 }).success).toBe(false)
  })
})

describe('canReportGroup: the caller only', () => {
  it('is true for an eligible member on the thread and on the members response, and false for admins and 1:1 chats', async () => {
    const w = await world()
    for (const [, threadId, who] of kinds(w)) {
      expect((await read(who, threadId)).canReportGroup).toBe(true)
      expect((await as(who)('messages.read', { threadId })).thread.canReportGroup).toBe(true)
    }
    for (const [who, threadId] of [[w.coach, w.offering], [w.coach, w.event], [w.coach, w.group], [w.nina, w.event], [w.owner, w.adult]] as const) {
      expect((await read(who, threadId)).canReportGroup).toBe(false)
      expect((await as(who)('messages.read', { threadId })).thread.canReportGroup).toBe(false)
    }
    for (const who of [w.maya, w.coach]) {
      expect((await read(who, w.direct)).canReportGroup).toBe(false)
      expect((await as(who)('messages.read', { threadId: w.direct })).thread.canReportGroup).toBe(false)
    }
  })

  it('never appears on roster entries and never describes another member', async () => {
    const w = await world()
    const asMaya = await read(w.maya, w.offering)
    const asCoach = await read(w.coach, w.offering)
    expect(asMaya.canReportGroup).toBe(true)
    expect(asCoach.canReportGroup).toBe(false)
    for (const response of [asMaya, asCoach, await read(w.ava, w.adult), await read(w.owner, w.adult)]) {
      for (const member of response.members) expect(Object.keys(member)).not.toContain('canReportGroup')
    }
    const picker = await as(w.maya)('messages.members', { threadId: w.offering, mentionPicker: true })
    expect(picker.canReportGroup).toBe(false)
  })

  it('does not depend on whether the caller can leave', async () => {
    const w = await world()
    const leave = await read(w.maya, w.offering)
    expect(leave.canLeave).toBe(false)
    expect(leave.canReportGroup).toBe(true)
  })
})

describe('the read-only check agrees with the sync for callers with an active row', () => {
  it('matches the post-sync state in each kind, with and without a provider block', async () => {
    for (const blocked of [false, true]) {
      await resetDb()
      const w = await world()
      if (blocked) await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
      const asked = new Map<string, boolean>()
      for (const [threadId, who] of [[w.offering, w.maya], [w.offering, w.sam], [w.event, w.maya], [w.group, w.maya]] as const) {
        const active = (await memberRow(threadId, who)).some((r) => r.left_at === null)
        if (!active) continue
        const verdict = await report(who, threadId, 'spam').then(() => true, (e: { code?: string }) => (e.code === 'not_found' ? false : Promise.reject(e)))
        asked.set(`${threadId}:${who.userId}`, verdict)
      }
      await db.query(`DELETE FROM message_reports`)
      for (const [threadId, who] of [[w.offering, w.maya], [w.offering, w.sam], [w.event, w.maya], [w.group, w.maya]] as const) {
        if (!asked.has(`${threadId}:${who.userId}`)) continue
        const afterSync = await read(who, threadId).then(() => true, (e: { code?: string }) => (e.code === 'not_found' ? false : Promise.reject(e)))
        expect(asked.get(`${threadId}:${who.userId}`)).toBe(afterSync)
      }
    }
  })
})

describe('migration 0074 constraints', () => {
  const insertGroup = (id: string, reporter: Actor, conversationId: string | null, reason: string | null, reported: string | null = null, target = 'group_conversation') =>
    db.query(`INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, target_type, reason) VALUES ($1, $2, $3, $4, $5, $6)`, [id, conversationId, reporter.userId, reported, target, reason])

  it('defaults old-style inserts to user, rejects a person row with no person and a group row with one, and requires a group reason', async () => {
    const w = await world()
    await db.query(`INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5, 'free text')`, [newId('rpt'), w.coach.providerId, w.direct, w.coach.userId, w.maya.userId])
    expect(await db.query(`SELECT target_type FROM message_reports`)).toEqual([{ target_type: 'user' }])
    await expect(insertGroup(newId('rpt'), w.maya, w.offering, 'spam', w.sam.userId)).rejects.toThrow()
    await expect(db.query(`INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, target_type, reason) VALUES ($1, $2, $3, NULL, 'user', 'x')`, [newId('rpt'), w.direct, w.maya.userId])).rejects.toThrow()
    await expect(insertGroup(newId('rpt'), w.maya, w.offering, null)).rejects.toThrow()
    await expect(insertGroup(newId('rpt'), w.maya, w.offering, 'Selling things')).rejects.toThrow()
    await expect(insertGroup(newId('rpt'), w.maya, w.offering, 'spam', null, 'other_kind')).rejects.toThrow()
  })

  it('allows one group report per reporter and conversation, and keeps the row when the conversation is deleted', async () => {
    const w = await world()
    await insertGroup(newId('rpt'), w.maya, w.offering, 'spam')
    await expect(insertGroup(newId('rpt'), w.maya, w.offering, 'other')).rejects.toThrow()
    await insertGroup(newId('rpt'), w.maya, w.event, 'spam')
    await insertGroup(newId('rpt'), w.sam, w.offering, 'spam')
    await db.query(`DELETE FROM conversations WHERE id = $1`, [w.event])
    expect(await db.query(`SELECT reporter_user_id, reason FROM message_reports WHERE conversation_id IS NULL AND target_type = 'group_conversation'`)).toEqual([{ reporter_user_id: w.maya.userId, reason: 'spam' }])
    expect(await db.query(`SELECT count(*)::int AS n FROM message_reports WHERE target_type = 'group_conversation'`)).toEqual([{ n: 3 }])
  })
})
