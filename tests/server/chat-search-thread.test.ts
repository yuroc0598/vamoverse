import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { groupOf } from '../helpers/chat-group'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Rae Outsider')])
  const threadId = await groupOf(coach, 'Clinic', [maya, sam])
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  return { coach, maya, sam, rae, threadId, direct }
}

const search = (who: Actor, threadId: string, q: string, extra: Record<string, unknown> = {}) => as(who)('messages.searchThread', { threadId, q, ...extra } as never)
const idOf = async (body: string) => (await db.query<{ id: string }>(`SELECT id FROM messages WHERE body = $1`, [body]))[0].id
const snapshot = async () => {
  const tables = await db.query<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)
  const out: Record<string, string> = {}
  for (const { tablename } of tables) {
    const row = (await db.query<{ n: number; h: string | null }>(`SELECT count(*)::int AS n, md5(string_agg(t::text, '|' ORDER BY t::text)) AS h FROM "${tablename}" t`))[0]
    out[tablename] = `${row.n}:${row.h}`
  }
  return out
}
const state = async (threadId: string, userId: string) => ({
  member: (await db.query(`SELECT last_read_at, marked_unread FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]))[0],
  notifications: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n,
  messages: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n,
})

describe('messages.searchThread results', () => {
  it('finds text in this chat only, newest first, case-insensitive, with sender and date, and jumps by id', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Bring the Red balls' })
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'no match here' })
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'red balls are in the bag' })
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'red in the 1:1' })
    const r = await search(w.sam, w.threadId, 'RED BALLS')
    expect(r.items.map((i) => i.text)).toEqual(['red balls are in the bag', 'Bring the Red balls'])
    expect(r.items[0]).toMatchObject({ messageId: await idOf('red balls are in the bag'), sender: { label: 'Alex Rivera', shownAs: 'real', mine: false } })
    expect(r.items[0].sentAt).toBeInstanceOf(Date)
    expect(r.next).toBeNull()
    const win = await as(w.sam)('messages.openSearchHit', { threadId: w.threadId, messageId: r.items[1].messageId })
    expect(win.anchorId).toBe(r.items[1].messageId)
    expect(win.messages.find((m) => m.id === win.anchorId)!.body).toBe('Bring the Red balls')
  })

  it('matches literally: wildcards and regex characters are plain text', async () => {
    const w = await world()
    for (const body of ['50% off', 'a_b', 'x.y', 'plain']) await as(w.maya)('messages.send', { threadId: w.threadId, body })
    expect((await search(w.sam, w.threadId, '%')).items.map((i) => i.text)).toEqual(['50% off'])
    expect((await search(w.sam, w.threadId, '_')).items.map((i) => i.text)).toEqual(['a_b'])
    expect((await search(w.sam, w.threadId, '.')).items.map((i) => i.text)).toEqual(['x.y'])
    expect((await search(w.sam, w.threadId, 'p.a')).items).toEqual([])
  })

  it('searches the message body only, never the sender name, alias, handle or mention text', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'see you at court' })
    const alias = (await db.query<{ alias: string }>(`SELECT alias FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId]))[0].alias
    const username = (await db.query<{ username: string }>(`SELECT username FROM users WHERE id = $1`, [w.maya.userId]))[0].username
    for (const q of ['Maya', 'Chen', alias, alias.split(' ')[0], username, '@maya']) expect((await search(w.sam, w.threadId, q)).items, q).toEqual([])
    expect((await search(w.sam, w.threadId, 'court')).items).toHaveLength(1)
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'hello everyone' })
    const mentions = (await as(w.coach)('messages.members', { threadId: w.threadId, mentionPicker: true })).members.flatMap((m) => m.mention ? [m.mention] : [])
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'ping them', mentions: mentions.slice(0, 1) })
    expect((await search(w.sam, w.threadId, 'Maya')).items).toEqual([])
  })

  it('shows senders the way the chat shows them to this viewer and carries no photo, handle, profile or id', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'alias check' })
    const sam = await search(w.sam, w.threadId, 'alias check')
    const coach = await search(w.coach, w.threadId, 'alias check')
    const viaRead = (viewer: Actor) => as(viewer)('messages.read', { threadId: w.threadId }).then((r) => r.messages.find((m) => m.body === 'alias check')!)
    for (const [viewer, found] of [[w.sam, sam], [w.coach, coach]] as const) {
      const m = await viaRead(viewer)
      expect(found.items[0].sender).toEqual({ label: m.senderName, shownAs: m.senderShownAs, mine: false })
    }
    expect(sam.items[0].sender.shownAs).toBe('alias')
    expect(coach.items[0].sender).toMatchObject({ label: 'Maya Chen', shownAs: 'real' })
    const raw = JSON.stringify(sam)
    for (const secret of ['Maya', 'Chen', w.maya.userId, 'photoUrl', 'username', 'profile', 'playerId']) expect(raw).not.toContain(secret)
    expect(Object.keys(sam.items[0]).sort()).toEqual(['messageId', 'sender', 'sentAt', 'text'])
    await as(w.sam)('messages.setShowName', { threadId: w.threadId, show: true })
    await as(w.maya)('messages.setShowName', { threadId: w.threadId, show: true })
    expect((await search(w.sam, w.threadId, 'alias check')).items[0].sender).toMatchObject({ label: 'Maya Chen', shownAs: 'real' })
  })

  it('shows my own messages as mine and a deleted sender as the chat does', async () => {
    const w = await world()
    await as(w.sam)('messages.send', { threadId: w.threadId, body: 'mine one' })
    expect((await search(w.sam, w.threadId, 'mine one')).items[0].sender.mine).toBe(true)
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'direct from maya' })
    await db.query(`UPDATE users SET display_name = 'Deleted user', deleted_at = now() WHERE id = $1`, [w.maya.userId])
    const viaRead = (await as(w.coach)('messages.read', { threadId: w.direct })).messages.find((m) => m.body === 'direct from maya')!
    expect((await search(w.coach, w.direct, 'direct from')).items[0].sender).toEqual({ label: viaRead.senderName, shownAs: 'real', mine: false })
    expect(viaRead.senderName).toBe('Deleted user')
  })

  it('bounds the snippet and pages with a cursor that never repeats or skips', async () => {
    const w = await world()
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at)
      SELECT 'msg_s' || g, $1, $2, 'needle ' || g, now() - (100 - g) * interval '1 second' FROM generate_series(1, 45) g`, [w.threadId, w.maya.userId])
    const first = await search(w.sam, w.threadId, 'needle')
    expect(first.items).toHaveLength(20)
    expect(first.items[0].text).toBe('needle 45')
    expect(first.next).not.toBeNull()
    const second = await search(w.sam, w.threadId, 'needle', { after: first.next })
    const third = await search(w.sam, w.threadId, 'needle', { after: second.next, limit: 50 })
    expect([...first.items, ...second.items, ...third.items].map((i) => i.text)).toEqual(Array.from({ length: 45 }, (_, i) => `needle ${45 - i}`))
    expect(third.next).toBeNull()
    expect((await search(w.sam, w.threadId, 'needle', { limit: 1 })).items).toHaveLength(1)
    await expect(search(w.sam, w.threadId, 'needle', { limit: 51 })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(search(w.sam, w.threadId, 'needle', { after: 'garbage' })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(search(w.sam, w.threadId, '')).rejects.toMatchObject({ code: 'bad_request' })
    await expect(search(w.sam, w.threadId, 'x'.repeat(81))).rejects.toMatchObject({ code: 'bad_request' })
    const long = `${'a'.repeat(500)} needle ${'b'.repeat(500)}`
    await as(w.maya)('messages.send', { threadId: w.threadId, body: long })
    const hit = (await search(w.sam, w.threadId, 'needle ', { limit: 1 })).items[0]
    expect(hit.text.length).toBeLessThanOrEqual(242)
    expect(hit.text).toContain('needle')
  })
})

describe('messages.searchThread access', () => {
  it('refuses a stranger, a removed member and another chat’s id without echoing anything', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Secret plan' })
    const rae = await search(w.rae, w.threadId, 'Secret').catch((e) => e)
    expect(rae.code).toBe('not_found')
    expect(JSON.stringify(rae)).not.toContain('Secret plan')
    await expect(search(w.sam, 'cnv_missing', 'Secret')).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.sam.userId])
    await db.query(`UPDATE conversation_members SET left_by_sync = false WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.sam.userId])
    await expect(search(w.sam, w.threadId, 'Secret')).rejects.toMatchObject({ code: 'not_found' })
    await expect(search(w.rae, w.direct, 'hello')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('refuses a family the coach blocked in a group, and does not turn a denial into no matches', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Rain plan' })
    expect((await search(w.sam, w.threadId, 'Rain')).items).toHaveLength(1)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    await expect(search(w.sam, w.threadId, 'Rain')).rejects.toMatchObject({ code: 'not_found' })
    expect((await search(w.maya, w.threadId, 'Rain')).items).toHaveLength(1)
    expect((await search(w.maya, w.threadId, 'zzzz')).items).toEqual([])
  })

  it('never returns an update, system line or a message another audience may not see', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'visible words' })
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, system_kind) VALUES ('msg_sys', $1, NULL, 'words joined', 'system', 'joined')`, [w.threadId])
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, update_kind, audience, title) VALUES ('msg_upd', $1, NULL, 'words update body', 'update', 'booking_confirmed', 'coach', 'words title')`, [w.threadId]).catch(() => undefined)
    for (const who of [w.sam, w.coach]) expect((await search(who, w.threadId, 'words')).items.map((i) => i.text)).toEqual(['visible words'])
    expect((await search(w.coach, w.threadId, 'title')).items).toEqual([])
  })

  it('works in a 1:1 for both sides, mirrors reading while blocked, and stays inside that thread', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'Can we move Tuesday?' })
    await as(w.coach)('messages.send', { threadId: w.direct, body: 'Tuesday works' })
    for (const who of [w.maya, w.coach]) expect((await search(who, w.direct, 'tuesday')).items.map((i) => i.text)).toEqual(['Tuesday works', 'Can we move Tuesday?'])
    expect((await search(w.maya, w.direct, 'tuesday')).items.map((i) => i.sender)).toEqual([{ label: 'Alex Rivera', shownAs: 'real', mine: false }, { label: 'Maya Chen', shownAs: 'real', mine: true }])
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Tuesday group' })
    expect((await search(w.maya, w.direct, 'group')).items).toEqual([])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    const read = await as(w.maya)('messages.read', { threadId: w.direct }).then(() => 'reads', (e) => e.code as string)
    const found = await search(w.maya, w.direct, 'tuesday').then(() => 'reads', (e) => e.code as string)
    expect(found).toBe(read)
  })
})

describe('messages.searchThread and messages.openSearchHit write nothing, even when stored membership is stale', () => {
  it('leaves every table untouched on a clean chat', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'snapshot words' })
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'snapshot words direct' })
    for (const [who, threadId] of [[w.sam, w.threadId], [w.coach, w.threadId], [w.maya, w.direct], [w.coach, w.direct]] as const) {
      const before = await snapshot()
      const r = await search(who, threadId, 'snapshot')
      const win = await as(who)('messages.openSearchHit', { threadId, messageId: r.items[0].messageId })
      expect(win.anchorId).toBe(r.items[0].messageId)
      expect(await snapshot()).toEqual(before)
    }
  })

  it('denies a member whose booking ended even though the stored row is still active, without syncing', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'stale words' })
    const hit = (await search(w.sam, w.threadId, 'stale')).items[0]
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [w.sam.userId])
    await db.query(`UPDATE sessions SET status = 'cancelled'`)
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [w.sam.playerId])
    expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [w.threadId, w.sam.userId])).length).toBe(1)
    const before = await snapshot()
    await expect(search(w.sam, w.threadId, 'stale')).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.sam)('messages.openSearchHit', { threadId: w.threadId, messageId: hit.messageId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await snapshot()).toEqual(before)
    expect((await search(w.maya, w.threadId, 'stale')).items).toHaveLength(1)
  })

  it('denies a viewer who is no longer a live account and a chat the family was blocked from', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'gone words' })
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.sam.userId])
    await expect(search(w.sam, w.threadId, 'gone')).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    const before = await snapshot()
    await expect(search(w.maya, w.threadId, 'gone')).rejects.toMatchObject({ code: 'not_found' })
    expect(await snapshot()).toEqual(before)
  })
})

describe('messages.searchThread and the exact-source jump have no side effects', () => {
  it('does not mark read, notify, count unread or write', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'unread words' })
    await db.query(`UPDATE conversation_members SET last_read_at = now() - interval '1 day', marked_unread = true WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.sam.userId])
    const before = await state(w.threadId, w.sam.userId)
    const unread = (await as(w.sam)('messages.threads', {})).find((t) => t.id === w.threadId)!.unread
    const r = await search(w.sam, w.threadId, 'unread')
    await as(w.sam)('messages.openSearchHit', { threadId: w.threadId, messageId: r.items[0].messageId })
    expect(await state(w.threadId, w.sam.userId)).toEqual(before)
    expect((await as(w.sam)('messages.threads', {})).find((t) => t.id === w.threadId)!.unread).toBe(unread)
  })

  it('jumps in a 1:1 beyond the newest 200 with the same senders as reading, and refuses a stale or foreign source', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'old direct needle' })
    const id = await idOf('old direct needle')
    await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at)
      SELECT 'msg_d' || g, $1, $2, 'bulk ' || g, now() + g * interval '1 second' FROM generate_series(1, 230) g`, [w.direct, w.maya.userId])
    expect((await as(w.coach)('messages.read', { threadId: w.direct })).messages.some((m) => m.id === id)).toBe(false)
    await db.query(`UPDATE conversation_members SET last_read_at = now() - interval '1 day' WHERE conversation_id = $1 AND user_id = $2`, [w.direct, w.coach.userId])
    const before = await state(w.direct, w.coach.userId)
    const hit = (await search(w.coach, w.direct, 'old direct needle')).items[0]
    const win = await as(w.coach)('messages.openSearchHit', { threadId: w.direct, messageId: hit.messageId })
    expect(win.anchorId).toBe(id)
    expect(win.messages.find((m) => m.id === id)).toMatchObject({ body: 'old direct needle', senderName: 'Maya Chen', mine: false })
    expect(await state(w.direct, w.coach.userId)).toEqual(before)
    await expect(as(w.rae)('messages.openSearchHit', { threadId: w.direct, messageId: id })).rejects.toMatchObject({ code: 'not_found' })
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'direct only' })
    await as(w.maya)('messages.send', { threadId: w.threadId, body: 'group only' })
    const groupId = await idOf('group only')
    await expect(as(w.maya)('messages.openSearchHit', { threadId: w.direct, messageId: groupId })).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`DELETE FROM messages WHERE id = $1`, [id])
    await expect(as(w.coach)('messages.openSearchHit', { threadId: w.direct, messageId: hit.messageId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a hit that became inaccessible cannot open a different message in a group', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'first needle' })
    await as(w.coach)('messages.send', { threadId: w.threadId, body: 'second needle' })
    const hit = (await search(w.sam, w.threadId, 'first needle')).items[0]
    await db.query(`DELETE FROM messages WHERE id = $1`, [hit.messageId])
    await expect(as(w.sam)('messages.openSearchHit', { threadId: w.threadId, messageId: hit.messageId })).rejects.toMatchObject({ code: 'not_found' })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    const second = await idOf('second needle')
    await expect(as(w.sam)('messages.openSearchHit', { threadId: w.threadId, messageId: second })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('messages.readAround stays group-only for other callers', () => {
  it('still refuses a 1:1 chat', async () => {
    const w = await world()
    await as(w.maya)('messages.send', { threadId: w.direct, body: 'direct only' })
    await expect(as(w.maya)('messages.readAround', { threadId: w.direct, messageId: await idOf('direct only') })).rejects.toMatchObject({ code: 'bad_request' })
  })
})

describe('search privacy plumbing', () => {
  it('records no query text in activity events and is marked private', async () => {
    const { commandEvent } = await import('@/server/activity/events')
    expect(commandEvent('messages.searchThread', { threadId: 'cnv_x', q: 'secret' }, { items: [{ text: 'secret' }] })).toBeNull()
    expect(commandEvent('messages.openSearchHit', { threadId: 'cnv_x', messageId: 'msg_x' }, {})).toBeNull()
  })
})
