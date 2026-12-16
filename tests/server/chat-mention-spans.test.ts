import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { mentionRef } from '@/server/modules/messaging/mentions'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam, olive, dana]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  const ref = (from: Actor, to: Actor) => mentionRef(threadId, from.userId, to.userId)
  const read = async (who: Actor) => (await as(who)('messages.read', { threadId })).messages
  const seen = async (who: Actor, id: string) => (await read(who)).find((m) => m.id === id)!
  const send = (who: Actor, body: string, mentions?: string[], mentionSpans?: unknown) => as(who)('messages.send', { threadId, body, ...(mentions ? { mentions } : {}), ...(mentionSpans !== undefined ? { mentionSpans } : {}) })
  return { coach, maya, sam, olive, dana, threadId, ref, read, seen, send }
}

type World = Awaited<ReturnType<typeof world>>

const span = (body: string, nth: number, ref: string) => {
  let at = -1
  for (let i = 0; i <= nth; i++) at = body.indexOf('@member', at + 1)
  return { ref, start: at, end: at + 7 }
}

const invalid = { code: 'bad_request', details: { reason: 'mention_invalid', field: 'mentions' } }
const spanRows = () => db.query<{ message_id: string; ordinal: number; mentioned_user_id: string; start_offset: number; end_offset: number }>(`SELECT message_id, ordinal, mentioned_user_id, start_offset, end_offset FROM chat_message_mention_spans ORDER BY message_id, ordinal`)
const mentionRows = () => db.query<{ mentioned_user_id: string }>(`SELECT mentioned_user_id FROM chat_message_mentions`)
const messageCount = async (threadId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [threadId]))[0].n
const pickerLabel = async (who: Actor, threadId: string, target: Actor) =>
  (await as(who)('messages.members', { threadId, mentionPicker: true })).members.find((m) => m.mention === mentionRef(threadId, who.userId, target.userId))!.label

async function sendTwo(w: World) {
  const body = 'Hi @member and @member and @member'
  const sent = await w.send(w.sam, body, [w.ref(w.sam, w.maya), w.ref(w.sam, w.olive)], [span(body, 0, w.ref(w.sam, w.maya)), span(body, 2, w.ref(w.sam, w.olive))])
  return { body, sent }
}

describe('messages.send with mention spans', () => {
  it('stores explicit spans and shows each reader only a label that reader may see', async () => {
    const w = await world()
    const { body, sent } = await sendTwo(w)
    expect(sent.mentionSpans).toEqual([{ start: 3, end: 10, label: await pickerLabel(w.sam, w.threadId, w.maya) }, { start: 27, end: 34, label: await pickerLabel(w.sam, w.threadId, w.olive) }])
    expect((await spanRows()).map((r) => [r.ordinal, r.start_offset, r.end_offset])).toEqual([[0, 3, 10], [1, 27, 34]])
    expect(await mentionRows()).toHaveLength(2)
    const asCoach = await w.seen(w.coach, sent.id)
    expect(asCoach).toMatchObject({ body, mentionSpans: [{ start: 3, end: 10, label: 'Maya Chen' }, { start: 27, end: 34, label: 'Olive Quinn' }] })
    const asDana = await w.seen(w.dana, sent.id)
    expect(asDana.mentionSpans).toEqual([{ start: 3, end: 10, label: await pickerLabel(w.dana, w.threadId, w.maya) }, { start: 27, end: 34, label: await pickerLabel(w.dana, w.threadId, w.olive) }])
    expect(JSON.stringify(asDana.mentionSpans)).not.toMatch(/Maya|Olive|Chen|Quinn/)
    const asMaya = await w.seen(w.maya, sent.id)
    expect(asMaya.mentionSpans).toEqual([{ start: 3, end: 10, label: 'Me' }, { start: 27, end: 34, label: await pickerLabel(w.maya, w.threadId, w.olive) }])
    expect(asMaya).toMatchObject({ body, mentionsMe: true })
    expect((await w.seen(w.dana, sent.id)).mentionsMe).toBe(false)
  })

  it('never exposes refs or user ids and leaves the typed @member without a span unlabelled', async () => {
    const w = await world()
    const { sent } = await sendTwo(w)
    const refs = [w.ref(w.sam, w.maya), w.ref(w.sam, w.olive)]
    for (const who of [w.coach, w.maya, w.dana, w.sam]) {
      const text = JSON.stringify(await w.read(who)) + JSON.stringify(await as(who)('messages.readAround', { threadId: w.threadId, messageId: sent.id }))
      for (const secret of [...refs, w.maya.userId, w.olive.userId]) expect(text).not.toContain(secret)
      expect((await w.seen(who, sent.id)).mentionSpans).toHaveLength(2)
    }
    expect(JSON.stringify(sent)).not.toMatch(new RegExp(`${refs[0]}|${refs[1]}|${w.maya.userId}`))
  })

  it('counts a repeated member twice and keeps typed unbound text neutral', async () => {
    const w = await world()
    const body = '@member @member @member'
    const ref = w.ref(w.sam, w.olive)
    const sent = await w.send(w.sam, body, [ref, ref], [span(body, 0, ref), span(body, 2, ref)])
    const label = await pickerLabel(w.sam, w.threadId, w.olive)
    expect((await w.seen(w.coach, sent.id)).mentionSpans).toEqual([{ start: 0, end: 7, label: 'Olive Quinn' }, { start: 16, end: 23, label: 'Olive Quinn' }])
    expect(sent.mentionSpans).toEqual([{ start: 0, end: 7, label }, { start: 16, end: 23, label }])
    expect(await mentionRows()).toHaveLength(1)
    expect(await spanRows()).toHaveLength(2)
  })

  it('shows nothing for legacy bindings, typed names, unbound @member text and empty spans', async () => {
    const w = await world()
    const ref = w.ref(w.sam, w.maya)
    const legacy = await w.send(w.sam, 'Hi @member', [ref])
    const typed = await w.send(w.sam, '@Maya.Chen @member typed')
    const empty = await w.send(w.sam, 'plain @member', undefined, [])
    for (const who of [w.coach, w.maya, w.dana]) for (const m of [legacy, typed, empty]) {
      const seen = await w.seen(who, m.id)
      expect(seen).not.toHaveProperty('mentionSpans')
    }
    expect(legacy).not.toHaveProperty('mentionSpans')
    expect((await w.seen(w.maya, legacy.id)).mentionsMe).toBe(true)
    expect(await spanRows()).toEqual([])
  })

  it('measures spans in UTF-16 positions of the trimmed body', async () => {
    const w = await world()
    const ref = w.ref(w.sam, w.maya)
    const sent = await w.send(w.sam, '  🎾 @member ok  ', [ref], [{ ref, start: 3, end: 10 }])
    const stored = (await db.query<{ body: string }>(`SELECT body FROM messages WHERE id = $1`, [sent.id]))[0].body
    expect(stored).toBe('🎾 @member ok')
    expect(stored.slice(3, 10)).toBe('@member')
    expect((await w.seen(w.coach, sent.id)).mentionSpans).toEqual([{ start: 3, end: 10, label: 'Maya Chen' }])
    const before = await messageCount(w.threadId)
    await expect(w.send(w.sam, '  🎾 @member ok  ', [ref], [{ ref, start: 5, end: 12 }])).rejects.toMatchObject(invalid)
    expect(await messageCount(w.threadId)).toBe(before)
  })
})

describe('refused mention spans', () => {
  it('refuses the whole send, writing no message, binding, span or delivery', async () => {
    const w = await world()
    const maya = w.ref(w.sam, w.maya)
    const olive = w.ref(w.sam, w.olive)
    const body = 'a @member b @member'
    const good = { ref: maya, start: 2, end: 9 }
    const other = { ref: olive, start: 12, end: 19 }
    const before = await messageCount(w.threadId)
    const noticesBefore = (await db.query(`SELECT 1 FROM notifications`)).length
    const cases: [string[] | undefined, unknown][] = [
      [[maya], [{ ...good, ref: olive }]],
      [[maya, olive], [good]],
      [[maya], [good, other]],
      [undefined, [good]],
      [[maya], [{ ...good, end: 8 }]],
      [[maya], [{ ...good, start: 3, end: 10 }]],
      [[maya], [{ ...good, start: -1, end: 6 }]],
      [[maya], [{ ...good, start: 2.5, end: 9.5 }]],
      [[maya], [{ ...good, start: '2', end: 9 }]],
      [[maya], [{ ...good, extra: 1 }]],
      [[maya], [{ ref: maya, start: 2 }]],
      [[maya], [{ ...good, ref: 'short' }]],
      [[maya], [{ ...good, ref: 'A'.repeat(22) }]],
      [[maya, olive], [other, good]],
      [[maya], [good, { ...good }]],
      [[maya], [good, { ref: maya, start: 8, end: 15 }]],
      [[maya], [null]],
      [[maya], ['x']],
      [[maya], [[good]]],
      [[maya], Array(51).fill(good)],
      [[maya], null],
      [[maya], {}],
      [[maya], 'x'],
      [[maya], 7],
      [[maya], { length: 1, 0: good }],
      [undefined, { ref: maya, start: 2, end: 9 }],
      [[maya], [{ ...good, ref: w.ref(w.olive, w.maya) }]],
      [[maya], [{ ref: mentionRef(w.threadId, w.sam.userId, w.sam.userId), start: 2, end: 9 }]],
    ]
    for (const [mentions, spans] of cases) {
      const error = await w.send(w.sam, body, mentions, spans).catch((e) => e)
      expect(error, JSON.stringify([mentions, spans])).toMatchObject(invalid)
      expect(error.details).toEqual(invalid.details)
    }
    expect(await messageCount(w.threadId)).toBe(before)
    expect(await spanRows()).toEqual([])
    expect(await mentionRows()).toEqual([])
    expect((await db.query(`SELECT 1 FROM notifications`)).length).toBe(noticesBefore)
  })

  it('refuses spans in a 1:1 chat and spans out of range', async () => {
    const w = await world()
    const direct = (await as(w.coach)('messages.start', { playerId: w.maya.playerId })).threadId
    const ref = mentionRef(direct, w.coach.userId, w.maya.userId)
    await expect(as(w.coach)('messages.send', { threadId: direct, body: '@member', mentions: [ref], mentionSpans: [{ ref, start: 0, end: 7 }] })).rejects.toMatchObject(invalid)
    await expect(as(w.coach)('messages.send', { threadId: direct, body: '@member', mentionSpans: [{ ref, start: 0, end: 7 }] })).rejects.toMatchObject(invalid)
    for (const bad of [null, {}, 'x']) await expect(as(w.coach)('messages.send', { threadId: direct, body: '@member', mentionSpans: bad })).rejects.toMatchObject(invalid)
    const sent = await as(w.coach)('messages.send', { threadId: direct, body: '@member', mentionSpans: [] })
    expect(sent).not.toHaveProperty('mentionSpans')
    const r = w.ref(w.sam, w.maya)
    await expect(w.send(w.sam, '@member', [r], [{ ref: r, start: 0, end: 14 }])).rejects.toMatchObject(invalid)
    expect(await spanRows()).toEqual([])
  })
})

describe('mention span labels by viewer authorization', () => {
  it('leaves out spans for people the reader cannot mention or see a label for', async () => {
    const w = await world()
    const { sent } = await sendTwo(w)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.dana.userId, w.maya.userId])
    expect((await w.seen(w.dana, sent.id)).mentionSpans).toEqual([{ start: 27, end: 34, label: await pickerLabel(w.dana, w.threadId, w.olive) }])
    expect((await w.seen(w.maya, sent.id)).mentionSpans).toEqual([{ start: 3, end: 10, label: 'Me' }, { start: 27, end: 34, label: await pickerLabel(w.maya, w.threadId, w.olive) }])
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.olive.userId])
    expect((await w.seen(w.coach, sent.id)).mentionSpans).toEqual([{ start: 3, end: 10, label: 'Maya Chen' }])
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.maya.userId])
    expect(await w.seen(w.coach, sent.id)).not.toHaveProperty('mentionSpans')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    expect((await w.seen(w.coach, sent.id))).not.toHaveProperty('mentionSpans')
  })

  it('omits spans when the stored span no longer matches the shown text', async () => {
    const w = await world()
    const { sent } = await sendTwo(w)
    await db.query(`UPDATE chat_message_mention_spans SET start_offset = start_offset + 1, end_offset = end_offset + 1 WHERE message_id = $1 AND ordinal = 0`, [sent.id])
    expect((await w.seen(w.coach, sent.id)).mentionSpans).toEqual([{ start: 27, end: 34, label: 'Olive Quinn' }])
  })
})

describe('mention spans on pins and announcements', () => {
  it('labels a pinned message for each reader from its exact source, and the pin keeps notification and binding behavior', async () => {
    const w = await world()
    const { sent } = await sendTwo(w)
    const pinned = await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: sent.id })
    expect(pinned.pins.items[0]).toMatchObject({ kind: 'message', jump: { messageId: sent.id }, mentionSpans: [{ start: 3, end: 10, label: 'Maya Chen' }, { start: 27, end: 34, label: 'Olive Quinn' }] })
    const details = await as(w.coach)('messages.groupDetails', { threadId: w.threadId })
    expect(details.pins.items[0].mentionSpans).toHaveLength(2)
    const forDana = (await as(w.dana)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })).items[0]
    expect(forDana.mentionSpans).toEqual([{ start: 3, end: 10, label: await pickerLabel(w.dana, w.threadId, w.maya) }, { start: 27, end: 34, label: await pickerLabel(w.dana, w.threadId, w.olive) }])
    expect(JSON.stringify(forDana)).not.toMatch(/Maya|Olive|Chen|Quinn/)
    const forMaya = (await as(w.maya)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })).items[0]
    expect(forMaya.mentionSpans?.[0]).toEqual({ start: 3, end: 10, label: 'Me' })
    const secrets = [w.ref(w.sam, w.maya), w.maya.userId, w.olive.userId]
    for (const secret of secrets) expect(JSON.stringify([pinned, details, forDana, forMaya])).not.toContain(secret)
    expect(await mentionRows()).toHaveLength(2)
  })

  it('omits pin labels when the source is not loadable, was a different text, or the label is denied', async () => {
    const w = await world()
    const { sent } = await sendTwo(w)
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: sent.id })
    await db.query(`UPDATE messages SET body = 'Hi @member and @member and @membeR' WHERE id = $1`, [sent.id])
    expect((await as(w.coach)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })).items[0]).not.toHaveProperty('mentionSpans')
    await db.query(`UPDATE messages SET body = 'Hi @member and @member and @member' WHERE id = $1`, [sent.id])
    expect((await as(w.coach)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })).items[0].mentionSpans).toHaveLength(2)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.dana.userId, w.olive.userId])
    expect((await as(w.dana)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })).items[0].mentionSpans).toEqual([{ start: 3, end: 10, label: await pickerLabel(w.dana, w.threadId, w.maya) }])
  })

  it('leaves announcements and unbound pinned text unchanged', async () => {
    const w = await world()
    const plain = await w.send(w.sam, 'see @member ok')
    await as(w.coach)('messages.pin', { threadId: w.threadId, messageId: plain.id })
    const announced = await as(w.coach)('messages.announce', { threadId: w.threadId, body: 'Hello @member all' })
    const items = [...announced.pins.items, ...(await as(w.coach)('messages.groupRecords', { threadId: w.threadId, which: 'pins' })).items, ...(await as(w.maya)('messages.groupRecords', { threadId: w.threadId, which: 'announcements' })).items]
    expect(items.length).toBeGreaterThanOrEqual(4)
    for (const item of items) expect(item).not.toHaveProperty('mentionSpans')
  })
})
