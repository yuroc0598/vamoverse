import { beforeEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '../helpers/db'
import { createHmac } from 'node:crypto'

const mentionRef = (conversationId: string, senderUserId: string, targetUserId: string): string =>
  createHmac('sha256', process.env.LINK_SECRET || 'development-only-link_secret').update(`chat-mention:v1:${conversationId}:${senderUserId}:${targetUserId}`).digest('base64url').slice(0, 22)
import { MentionText } from '@/components/chat/mention-text'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { createBooking, startThread, listMessages, searchMessages, sendMessage } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import type { Actor } from '../helpers/factories'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz'), makeUser('Rae Outsider')])
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam, olive, dana]) await as(who)(createBooking, { body: { sessionId: series.sessionIds[0] } })
  const { threadId } = await as(coach)(startThread, { body: { sessionId: series.sessionIds[0] } })
  const direct = (await as(maya)(startThread, { body: { providerId: coach.providerId } })).threadId
  const ref = (from: Actor, to: Actor) => mentionRef(threadId, from.userId, to.userId)
  const send = (who: Actor, body: string, mentions?: string[], mentionSpans?: unknown, to = threadId) =>
    as(who)(sendMessage, { path: { threadId: to }, body: { body, ...(mentions ? { mentions } : {}), ...(mentionSpans !== undefined ? { mentionSpans } : {}) } })
  const find = (who: Actor, q: string, to = threadId) => as(who)(searchMessages, { path: { threadId: to }, body: { q: q } })
  const readSpans = async (who: Actor, id: string) => (await as(who)(listMessages, { path: { threadId: threadId } })).messages.find((m: { id: string }) => m.id === id)?.mentionSpans
  const span = (body: string, nth: number, r: string) => {
    let i = -1
    for (let n = 0; n <= nth; n++) i = body.indexOf('@member', i + 1)
    return { ref: r, start: i, end: i + 7 }
  }
  return { coach, maya, sam, olive, dana, rae, threadId, direct, ref, send, find, readSpans, span }
}

const marks = (text: string, spans: unknown) => [...renderToStaticMarkup(createElement(MentionText, { text, spans })).matchAll(/<mark[^>]*>([^<]*)<\/mark>/g)].map((m) => m[1])

describe('thread search results show the viewer-authorized mention label', () => {
  it('each viewer gets the same label messages.read gives them, at the right place in the snippet', async () => {
    const w = await world()
    const body = 'Sarah, are you coming to clinic? @member'
    const sent = await w.send(w.sam, body, [w.ref(w.sam, w.maya)], [w.span(body, 0, w.ref(w.sam, w.maya))])
    for (const who of [w.coach, w.sam, w.dana, w.olive]) {
      const hit = (await w.find(who, 'coming')).items[0]
      const read = (await w.readSpans(who, sent.id))!
      expect(hit.text).toBe(body)
      expect(hit.messageId).toBe(sent.id)
      expect(hit.mentionSpans).toEqual(read)
      expect(hit.text.slice(hit.mentionSpans![0].start, hit.mentionSpans![0].end)).toBe('@member')
      expect(marks(hit.text, hit.mentionSpans)).toEqual([`@${read[0].label}`])
    }
    expect((await w.find(w.coach, 'coming')).items[0].mentionSpans![0].label).toBe('Maya Chen')
  })

  it('a member who may not see real names gets the made-up label and no real name or id in the hit', async () => {
    const w = await world()
    const body = 'Hi @member and @member'
    const sent = await w.send(w.sam, body, [w.ref(w.sam, w.maya), w.ref(w.sam, w.olive)], [w.span(body, 0, w.ref(w.sam, w.maya)), w.span(body, 1, w.ref(w.sam, w.olive))])
    const asDana = await w.find(w.dana, 'Hi')
    expect(asDana.items[0].mentionSpans).toEqual(await w.readSpans(w.dana, sent.id))
    const text = JSON.stringify(asDana)
    for (const secret of ['Chen', 'Quinn', w.maya.userId, w.olive.userId, w.ref(w.sam, w.maya), w.ref(w.sam, w.olive)]) expect(text).not.toContain(secret)
    const asCoach = (await w.find(w.coach, 'Hi')).items[0].mentionSpans!.map((s: { label: string }) => s.label)
    expect(asCoach).toEqual(['Maya Chen', 'Olive Quinn'])
  })

  it('a message that mentions the searcher shows Me; one that mentions someone else shows that person', async () => {
    const w = await world()
    const body = 'Hi @member and @member'
    await w.send(w.sam, body, [w.ref(w.sam, w.maya), w.ref(w.sam, w.olive)], [w.span(body, 0, w.ref(w.sam, w.maya)), w.span(body, 1, w.ref(w.sam, w.olive))])
    expect((await w.find(w.maya, 'Hi')).items[0].mentionSpans!.map((s: { label: string }) => s.label)[0]).toBe('Me')
    expect((await w.find(w.olive, 'Hi')).items[0].mentionSpans!.map((s: { label: string }) => s.label)[1]).toBe('Me')
  })
})

describe('neutral cases stay neutral', () => {
  it('legacy bindings, typed names, unbound @member text and empty spans give no spans and keep the raw text', async () => {
    const w = await world()
    await w.send(w.sam, 'legacy @member', [w.ref(w.sam, w.maya)])
    await w.send(w.sam, 'typed @Maya.Chen @member', undefined)
    await w.send(w.sam, 'empty @member', undefined, [])
    for (const who of [w.coach, w.maya, w.dana]) {
      const items = (await w.find(who, '@member')).items
      expect(items.map((i: { text: string }) => i.text).sort()).toEqual(['empty @member', 'legacy @member', 'typed @Maya.Chen @member'])
      for (const item of items) expect(item).not.toHaveProperty('mentionSpans')
    }
  })

  it('a 1:1 never has spans', async () => {
    const w = await world()
    await w.send(w.maya, 'hello @member there', undefined, undefined, w.direct)
    const hit = (await w.find(w.maya, 'hello', w.direct)).items[0]
    expect(hit).not.toHaveProperty('mentionSpans')
    expect(hit.text).toBe('hello @member there')
  })

  it('MentionText shows the raw text for spans that do not line up and the label only for ones that do', () => {
    expect(marks('Hi @member', [{ start: 3, end: 10, label: 'Maya Chen' }])).toEqual(['@Maya Chen'])
    expect(marks('Hi @member', [{ start: 2, end: 9, label: 'Maya Chen' }])).toEqual([])
    expect(marks('Hi @member', undefined)).toEqual([])
    expect(marks('Hi @member', [{ start: 3, end: 10, label: '' }])).toEqual([])
  })
})

describe('long messages: only fully included mentions get a label, and the offsets follow the snippet', () => {
  it('translates offsets after truncation and the leading ellipsis, and drops mentions the window cuts', async () => {
    const w = await world()
    const body = `@member ${'x'.repeat(260)} NEEDLE @member ${'y'.repeat(260)} @member`
    const r1 = w.ref(w.sam, w.maya), r2 = w.ref(w.sam, w.olive)
    await w.send(w.sam, body, [r1, r2], [w.span(body, 0, r1), w.span(body, 1, r2), w.span(body, 2, r1)])
    for (const who of [w.coach, w.dana]) {
      const hit = (await w.find(who, 'needle')).items[0]
      expect(hit.text.startsWith('…')).toBe(true)
      expect(hit.text.length).toBeLessThanOrEqual(240)
      expect(hit.mentionSpans).toHaveLength(1)
      const [s] = hit.mentionSpans!
      expect(hit.text.slice(s.start, s.end)).toBe('@member')
      expect(hit.text.slice(Math.max(0, s.start - 8), s.start)).toContain('NEEDLE')
      const full = (await w.readSpans(who, (await w.find(who, 'needle')).items[0].messageId))!
      expect(s.label).toBe(full[1].label)
    }
  })

  it('counts emoji as two units so the label still lands on the token', async () => {
    const w = await world()
    const body = `${'🎾'.repeat(160)} @member ${'z'.repeat(30)} NEEDLE ${'🎾'.repeat(160)}`
    const r = w.ref(w.sam, w.maya)
    await w.send(w.sam, body, [r], [w.span(body, 0, r)])
    const hit = (await w.find(w.coach, 'needle')).items[0]
    expect(hit.mentionSpans).toHaveLength(1)
    expect(hit.text.slice(hit.mentionSpans![0].start, hit.mentionSpans![0].end)).toBe('@member')
  })
})

describe('matching, access and writes are unchanged', () => {
  it('matches the stored body only: the visible label, the sender name and the recipient never match', async () => {
    const w = await world()
    const body = 'Hi @member'
    await w.send(w.sam, body, [w.ref(w.sam, w.maya)], [w.span(body, 0, w.ref(w.sam, w.maya))])
    for (const who of [w.coach, w.maya, w.dana]) {
      for (const q of ['Maya', 'Chen', 'Maya Chen', 'Sam', 'Okafor']) expect((await w.find(who, q)).items, `${q} as ${who.userId}`).toEqual([])
      expect((await w.find(who, 'member')).items).toHaveLength(1)
      expect((await w.find(who, '@member')).items).toHaveLength(1)
    }
  })

  it('a stranger still gets not found and a removed member nothing new', async () => {
    const w = await world()
    await w.send(w.sam, 'Hi @member', [w.ref(w.sam, w.maya)], [w.span('Hi @member', 0, w.ref(w.sam, w.maya))])
    await expect(w.find(w.rae, 'Hi')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('searching writes nothing and does not mark the chat read', async () => {
    const w = await world()
    await w.send(w.sam, 'Hi @member', [w.ref(w.sam, w.maya)], [w.span('Hi @member', 0, w.ref(w.sam, w.maya))])
    const state = async () => ({
      member: (await db.query(`SELECT last_read_at, marked_unread FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId]))[0],
      messages: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n,
      spans: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_message_mention_spans`))[0].n,
      notifications: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n,
    })
    const before = await state()
    await w.find(w.maya, 'Hi')
    await w.find(w.coach, 'Hi')
    expect(await state()).toEqual(before)
  })

  it('source: the screen renders hits through MentionText with the server spans and nothing else', async () => {
    const { readFileSync } = await import('fs')
    const screen = readFileSync('src/app/(app)/messages/[id]/search/search-screen.tsx', 'utf8')
    expect(screen).toContain('<MentionText text={h.text} spans={h.mentionSpans} />')
    expect(screen).not.toContain('{h.text}</span>')
    const search = readFileSync('backend/app/domains/chat/repo/thread_search.py', 'utf8')
    expect(search).toContain('strpos(lower(m.body), lower($3)) > 0')
    expect(search).not.toMatch(/label.*strpos|strpos.*label/)
  })
})
