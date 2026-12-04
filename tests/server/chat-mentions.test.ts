import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { flushActivity } from '@/server/activity/sink'
import { db } from '@/server/db'
import { mentionRef } from '@/server/modules/messaging/mentions'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

async function groupOf(coach: Awaited<ReturnType<typeof makeProvider>>, title: string, people: Actor[], startTime = '18:00') {
  const series = await makeSeries(coach, {
    title, audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime,
  })
  for (const who of people) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  return (await as(coach)('messages.start', { offeringId: series.offering.id })).threadId
}

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz'), makeUser('Rae Outsider')])
  const threadId = await groupOf(coach, 'Clinic', [maya, sam, olive, dana])
  const refs = async (who: Actor, thread = threadId) => {
    const r = await as(who)('messages.members', { threadId: thread })
    return r.members.filter((m) => m.mention).map((m) => ({ label: m.label, ref: m.mention! }))
  }
  return { coach, maya, sam, olive, dana, rae, threadId, refs }
}

const rowsFor = (userId: string) => db.query<{ kind: string; email_status: string; push_status: string }>(`SELECT kind, email_status, push_status FROM notifications WHERE user_id = $1 AND kind IN ('message.new', 'message.broadcast') ORDER BY created_at`, [userId])
const mentionRows = () => db.query<{ mentioned_user_id: string; message_id: string }>(`SELECT mentioned_user_id, message_id FROM chat_message_mentions`)
const messageCount = async (threadId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [threadId]))[0].n

const invalid = { code: 'bad_request', details: { reason: 'mention_invalid', field: 'mentions' } }

describe('messages.members: mention references', () => {
  it('gives the sender opaque references for other current group members, none for self or 1:1', async () => {
    const w = await world()
    const mine = await w.refs(w.sam)
    const self = (await as(w.sam)('messages.members', { threadId: w.threadId })).members.find((m) => m.me)!
    expect(self.mention).toBeNull()
    expect(mine).toHaveLength(4)
    for (const r of mine) expect(r.ref).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const direct = (await as(w.coach)('messages.start', { playerId: w.maya.playerId })).threadId
    expect((await as(w.coach)('messages.members', { threadId: direct })).members.every((m) => m.mention === null)).toBe(true)
    expect((await as(w.coach)('messages.members', { threadId: direct, mentionPicker: true })).members).toEqual([])
  })

  it('makes references stable for one sender and different for another sender or another chat', async () => {
    const w = await world()
    const a = await w.refs(w.sam)
    expect(await w.refs(w.sam)).toEqual(a)
    const seenBySam = a.find((r) => r.label === 'Alex Rivera')!.ref
    const seenByOlive = (await w.refs(w.olive)).find((r) => r.label === 'Alex Rivera')!.ref
    expect(seenBySam).not.toBe(seenByOlive)
    const other = await groupOf(w.coach, 'Other clinic', [w.sam, w.maya], '09:00')
    expect((await w.refs(w.sam, other)).find((r) => r.label === 'Alex Rivera')!.ref).not.toBe(seenBySam)
  })

  it('rechecks provider blocks in both directions when neither side owns the group', async () => {
    const host = await makeProvider('Alex Rivera')
    await verifySafety(host)
    const coachMember = await makeProvider('Drew Lane')
    await as(coachMember)('account.setLevel', { playsTennis: true, level: { tier: 'intermediate' } })
    const player = await makeUser('Maya Chen')
    const threadId = await groupOf(host, 'Clinic', [coachMember, player])
    const a = mentionRef(threadId, coachMember.userId, player.userId)
    const b = mentionRef(threadId, player.userId, coachMember.userId)
    const picker = (who: Actor) => as(who)('messages.members', { threadId, mentionPicker: true })
    expect((await picker(coachMember)).members.map((m) => m.mention)).toContain(a)
    expect((await picker(player)).members.map((m) => m.mention)).toContain(b)
    await db.query('INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)', [coachMember.providerId, player.userId])
    expect((await picker(coachMember)).members.map((m) => m.mention)).not.toContain(a)
    expect((await picker(player)).members.map((m) => m.mention)).not.toContain(b)
    await expect(as(coachMember)('messages.send', { threadId, body: 'Hi @member', mentions: [a] })).rejects.toMatchObject(invalid)
    await expect(as(player)('messages.send', { threadId, body: 'Hi @member', mentions: [b] })).rejects.toMatchObject(invalid)
    expect(await mentionRows()).toEqual([])
  })

  it('omits left, mutually blocked and deleted accounts from the picker even with membership rows', async () => {
    const w = await world()
    const before = (await w.refs(w.sam)).length
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.olive.userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2), ($3, $1)`, [w.sam.userId, w.maya.userId, w.dana.userId])
    expect((await w.refs(w.sam)).length).toBe(before - 3)
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.maya.userId])
    const picker = await as(w.coach)('messages.members', { threadId: w.threadId, mentionPicker: true })
    expect(picker.members.map((m) => m.label).sort()).toEqual(['Dana Cruz', 'Sam Okafor'])
    for (const m of picker.members) expect(m).toMatchObject({ username: null, profile: null })
    expect(JSON.stringify(picker)).not.toMatch(/Maya|Olive|playerId|usr_/)
  })
})

describe('messages.send with mentions', () => {
  it('deduplicates a selected member and shows only that member a mention flag', async () => {
    const w = await world()
    const target = (await w.refs(w.sam)).find((r) => r.label !== 'Alex Rivera')!
    const { id } = await as(w.sam)('messages.send', { threadId: w.threadId, body: 'Hi @member', mentions: [target.ref, target.ref] })
    const [row] = await mentionRows()
    expect(await mentionRows()).toHaveLength(1)
    expect(row.message_id).toBe(id)
    for (const u of [w.maya, w.olive, w.dana, w.coach, w.sam]) {
      const seen = (await as(u)('messages.read', { threadId: w.threadId })).messages.find((m) => m.id === id)!
      expect(seen).toMatchObject({ body: 'Hi @member', mentionsMe: u.userId === row.mentioned_user_id })
      expect(JSON.stringify(seen)).not.toContain(target.ref)
    }
  })

  it('treats typed names and aliases as ordinary text', async () => {
    const w = await world()
    const body = '@Olive Quinn @olive please see this'
    const { id } = await as(w.sam)('messages.send', { threadId: w.threadId, body })
    expect(await mentionRows()).toEqual([])
    expect((await as(w.olive)('messages.read', { threadId: w.threadId })).messages.find((m) => m.id === id)).toMatchObject({ body, mentionsMe: false })
    expect(await rowsFor(w.olive.userId)).toHaveLength(1)
  })

  it('preserves ordinary notification delivery without duplicates or sender-only names', async () => {
    const w = await world()
    vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    await db.query(`UPDATE users SET phone = '+14155550177', phone_verified_at = now(), notify_push = true WHERE id = $1`, [w.maya.userId])
    await db.query(`INSERT INTO devices (id, user_id, platform, token, environment) VALUES ('dev_m', $1, $2, $3, 'sandbox')`, [w.maya.userId, 'ios', 'a'.repeat(64)])
    while (await deliverPending(db)) {}
    push.mockClear()
    const ref = mentionRef(w.threadId, w.sam.userId, w.maya.userId)
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'Hi @member', mentions: [ref, ref] })
    expect(await rowsFor(w.maya.userId)).toHaveLength(1)
    await deliverPending(db)
    const deliveries = push.mock.calls.filter(([item]) => item.token === 'a'.repeat(64))
    expect(deliveries).toHaveLength(1)
    expect(JSON.stringify(deliveries)).toContain('@member')
    expect(JSON.stringify(deliveries)).not.toContain(ref)
  })

  it('cascades mention bindings when a message is deleted', async () => {
    const w = await world()
    const { id } = await as(w.sam)('messages.send', { threadId: w.threadId, body: 'Hi @member', mentions: [mentionRef(w.threadId, w.sam.userId, w.olive.userId)] })
    expect(await mentionRows()).toHaveLength(1)
    await db.query(`DELETE FROM messages WHERE id = $1`, [id])
    expect(await mentionRows()).toEqual([])
  })
})

describe('invalid mention references', () => {
  it('refuses the whole send without disclosing the ref or writing any delivery', async () => {
    const w = await world()
    const before = await messageCount(w.threadId)
    const send = (who: Actor, thread: string, mentions: string[]) => as(who)('messages.send', { threadId: thread, body: 'x', mentions })
    const forged = 'AAAAAAAAAAAAAAAAAAAAAA'
    const good = mentionRef(w.threadId, w.sam.userId, w.maya.userId)
    const other = await groupOf(w.coach, 'Other clinic', [w.sam, w.maya], '09:00')
    const stale = mentionRef(w.threadId, w.sam.userId, w.olive.userId)
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.olive.userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.sam.userId, w.dana.userId])
    for (const refs of [
      [good, forged], [''], [mentionRef(w.threadId, w.sam.userId, w.sam.userId)], [mentionRef(other, w.sam.userId, w.maya.userId)],
      [mentionRef(w.threadId, w.olive.userId, w.maya.userId)], [stale], [mentionRef(w.threadId, w.sam.userId, w.dana.userId)],
    ]) {
      const error = await send(w.sam, w.threadId, refs).catch((e) => e)
      expect(error).toMatchObject(invalid)
      expect(error.details).toEqual(invalid.details)
    }
    expect(await messageCount(w.threadId)).toBe(before)
    expect(await mentionRows()).toEqual([])
    expect(await db.query(`SELECT 1 FROM notifications WHERE kind IN ('message.new', 'message.broadcast')`)).toEqual([])
    const direct = (await as(w.coach)('messages.start', { playerId: w.maya.playerId })).threadId
    const directBefore = await messageCount(direct)
    await expect(send(w.coach, direct, [mentionRef(direct, w.coach.userId, w.maya.userId)])).rejects.toMatchObject(invalid)
    expect(await messageCount(direct)).toBe(directBefore)
  })

  it('keeps refs out of the activity log and rejects an oversized list', async () => {
    const w = await world()
    const ref = mentionRef(w.threadId, w.sam.userId, w.maya.userId)
    const forged = 'A'.repeat(22)
    vi.stubEnv('LOG_SINK', 'table')
    try {
      await expect(as(w.sam)('messages.send', { threadId: w.threadId, body: 'x', mentions: Array(21).fill(ref) })).rejects.toMatchObject({ code: 'bad_request' })
      await expect(as(w.sam)('messages.send', { threadId: w.threadId, body: 'x', mentions: [forged] })).rejects.toMatchObject(invalid)
      await as(w.sam)('messages.send', { threadId: w.threadId, body: 'ok', mentions: [ref] })
      await flushActivity()
      const logs = await db.query<{ ok: boolean; props: unknown }>(`SELECT ok, props FROM activity_log WHERE name = 'messages.send' ORDER BY ok`)
      expect(logs.map((log) => log.ok)).toEqual([false, false, true])
      const serialized = JSON.stringify(logs)
      expect(serialized).not.toContain(ref)
      expect(serialized).not.toContain(forged)
      expect(serialized).not.toContain(w.maya.userId)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
