import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { blockUser } from '@/server/modules/clients/blocks'
import { THREAD_TILE_CAP, unreadCount } from '@/server/modules/messaging/messages'
import { runAs } from '@/server/commands/run'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { groupOf } from '../helpers/chat-group'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const photo = (n: number) => `/api/photos/pho_${String(n).padStart(32, '0')}`
const setPhoto = (who: Actor, n: number) => db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [who.userId, photo(n)])
const list = (who: Actor) => as(who)('messages.threads', {})
const row = async (who: Actor, id: string) => (await list(who)).find((t) => t.id === id)!

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana, ken, rae] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz'), makeUser('Ken Ito'), makeUser('Rae Outsider')])
  const groupId = await groupOf(coach, 'Clinic', [maya, sam, olive, dana, ken])
  await Promise.all([coach, maya, sam, olive, dana, ken, rae].map((p, i) => setPhoto(p, i + 1)))
  for (const [i, who] of [maya, sam, olive, dana, ken].entries()) {
    await db.query(`UPDATE conversation_members SET joined_at = '2030-01-01T00:00:00Z'::timestamptz + make_interval(mins => $3) WHERE conversation_id = $1 AND user_id = $2`, [groupId, who.userId, i])
  }
  return { coach, maya, sam, olive, dana, ken, rae, groupId }
}

describe('Chat list rows: preview, time and order', () => {
  it('a group row previews its latest message, not the event subtitle, and marks only the viewer’s own text with Me', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.groupId, body: 'Bring water' })
    for (const who of [w.maya, w.coach]) {
      const t = await row(who, w.groupId)
      expect(t.subtitle).toBeTruthy()
      expect(t).toMatchObject({ lastMessage: 'Bring water', lastMessageMine: who === w.coach })
    }
    await as(w.maya)('messages.send', { threadId: w.groupId, body: 'See you there' })
    expect(await row(w.maya, w.groupId)).toMatchObject({ lastMessage: 'See you there', lastMessageMine: true })
    expect(await row(w.coach, w.groupId)).toMatchObject({ lastMessage: 'See you there', lastMessageMine: false })
    expect(await row(w.sam, w.groupId)).toMatchObject({ lastMessage: 'See you there', lastMessageMine: false })
  })

  it('a system line is never marked as the viewer’s own, and a thread with no visible message has none', async () => {
    const w = await world()
    const direct = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    await db.query(`INSERT INTO messages (id, conversation_id, body, kind, system_kind) VALUES ('msg_sys_1', $1, 'Maya booked a lesson', 'system', 'connected')`, [direct])
    expect(await row(w.maya, direct)).toMatchObject({ lastMessage: 'Maya booked a lesson', lastMessageMine: false })
    const fresh = await row(w.sam, w.groupId)
    expect(fresh.lastMessageMine).toBe(false)
    await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [w.groupId])
    expect(await row(w.sam, w.groupId)).toMatchObject({ lastMessage: null, lastMessageAt: null, lastMessageMine: false })
  })

  it('takes the time from the same row as the text', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.groupId, body: 'one' })
    await as(w.maya)('messages.send', { threadId: w.groupId, body: 'two' })
    const latest = (await db.query<{ at: Date; body: string }>(`SELECT created_at AS at, body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [w.groupId]))[0]
    expect(await row(w.sam, w.groupId)).toMatchObject({ lastMessage: latest.body, lastMessageAt: latest.at })
    await db.query(`UPDATE conversations SET last_message_at = now() + interval '3 days' WHERE id = $1`, [w.groupId])
    expect((await row(w.sam, w.groupId)).lastMessageAt).toEqual(latest.at)
  })

  it('sorts by latest visible message newest first, with rows without messages after them, ties broken by creation then id', async () => {
    const w = await world()
    const direct = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    const other = (await as(w.sam)('messages.start', { providerId: w.coach.providerId })).threadId
    await as(w.coach)('messages.send', { threadId: direct, body: 'to Maya' })
    await as(w.coach)('messages.send', { threadId: other, body: 'to Sam' })
    await as(w.coach)('messages.send', { threadId: w.groupId, body: 'to all' })
    const order = (await list(w.coach)).map((t) => t.id)
    expect(order.slice(0, 3)).toEqual([w.groupId, other, direct])
    await db.query(`UPDATE messages SET created_at = '2030-01-01T00:00:00Z' WHERE conversation_id = ANY($1::text[])`, [[direct, other]])
    const tied = (await list(w.coach)).map((t) => t.id)
    const ids = [direct, other].sort()
    const created = (await db.query<{ id: string; at: Date }>(`SELECT id, created_at AS at FROM conversations WHERE id = ANY($1::text[])`, [ids])).sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? -1 : 1))
    expect(tied.slice(0, 2)).toEqual(created.map((c) => c.id))
    await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [w.groupId])
    const after = (await list(w.coach)).map((t) => t.id)
    expect(after.indexOf(w.groupId)).toBeGreaterThan(after.indexOf(direct))
    expect(after.indexOf(w.groupId)).toBeGreaterThan(after.indexOf(other))
    expect(after).toEqual((await list(w.coach)).map((t) => t.id))
  })
})

describe('Chat list rows: photos', () => {
  it('a one-to-one row shows the other person’s own photo, and nothing once that person is blocked or deleted', async () => {
    const w = await world()
    const direct = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    await as(w.coach)('messages.send', { threadId: direct, body: 'hi' })
    expect((await row(w.maya, direct)).photoUrl).toBe(photo(1))
    expect((await row(w.coach, direct)).photoUrl).toBe(photo(2))
    await blockUser(db, w.maya.userId, w.coach.userId)
    expect((await row(w.maya, direct)).photoUrl).toBeNull()
    await db.query(`DELETE FROM user_blocks`)
    expect((await row(w.maya, direct)).photoUrl).toBe(photo(1))
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.coach.userId])
    expect((await row(w.maya, direct)).photoUrl).toBeNull()
  })

  it('a group row shows at most four tiles; a player sees the coach’s photo and anonymous tiles for members who keep their name hidden', async () => {
    const w = await world()
    const t = await row(w.maya, w.groupId)
    expect(t.photoUrl).toBeNull()
    expect(t.photoTiles).toHaveLength(THREAD_TILE_CAP)
    expect(t.photoTiles[0]).toEqual({ photoUrl: photo(1) })
    for (const tile of t.photoTiles.slice(1)) expect(tile).toEqual({ photoUrl: null })
    const json = JSON.stringify(t)
    for (const other of [w.sam, w.olive, w.dana, w.ken]) expect(json).not.toContain(other.userId)
    await as(w.sam)('messages.setShowName', { threadId: w.groupId, show: true })
    expect((await row(w.maya, w.groupId)).photoTiles.map((x) => x.photoUrl)).toContain(photo(3))
    expect((await row(w.maya, w.groupId)).photoTiles.map((x) => x.photoUrl)).not.toContain(photo(4))
  })

  it('the coach sees every real photo (up to four), never their own, and the viewer is never a tile', async () => {
    const w = await world()
    const t = await row(w.coach, w.groupId)
    expect(t.photoTiles.map((x) => x.photoUrl)).toEqual([photo(2), photo(3), photo(4), photo(5)])
    expect(t.photoTiles.map((x) => x.photoUrl)).not.toContain(photo(1))
    const own = await row(w.maya, w.groupId)
    expect(own.photoTiles.map((x) => x.photoUrl)).not.toContain(photo(2))
  })

  it('members who left, were deleted or are blocked either way are not tiles, and no child photo or id can appear', async () => {
    const w = await world()
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.groupId, w.sam.userId])
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.olive.userId])
    await blockUser(db, w.coach.userId, w.dana.userId)
    await blockUser(db, w.ken.userId, w.coach.userId)
    const t = await row(w.coach, w.groupId)
    expect(t.photoTiles.map((x) => x.photoUrl)).toEqual([photo(2)])
    const junior = await as(w.maya)('family.addJunior', { displayName: 'Mia Chen', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    await db.query(`UPDATE players SET photo_url = $2 WHERE id = $1`, [junior!.id, photo(99)]).catch(() => undefined)
    expect(JSON.stringify(await list(w.maya))).not.toContain(photo(99))
    expect(JSON.stringify(await list(w.maya))).not.toContain(junior!.id)
  })

  it('only members get a row, and a signed-out caller is refused', async () => {
    const w = await world()
    expect((await list(w.rae)).map((t) => t.id)).not.toContain(w.groupId)
    await expect(runAs(null)('messages.threads', {})).rejects.toMatchObject({ code: 'unauthorized' })
  })
})

describe('Chat list rows: unread counts and mute', () => {
  it('every row with a positive viewer unread keeps its count, muted or not, while the Chat badge still skips muted rows and listing writes nothing', async () => {
    const w = await world()
    const direct = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    await as(w.coach)('messages.send', { threadId: direct, body: 'a' })
    await as(w.coach)('messages.send', { threadId: w.groupId, body: 'b' })
    await as(w.coach)('messages.send', { threadId: w.groupId, body: 'c' })
    const before = await unreadCount(db, w.maya.userId)
    expect(await row(w.maya, w.groupId)).toMatchObject({ unread: 2, muted: false })
    await as(w.maya)('messages.mute', { threadId: w.groupId, muted: true })
    const state = JSON.stringify(await db.query(`SELECT * FROM conversation_members WHERE user_id = $1 ORDER BY conversation_id`, [w.maya.userId]))
    const muted = await row(w.maya, w.groupId)
    expect(muted).toMatchObject({ unread: 2, muted: true, swipeLeft: 'unmute' })
    expect(await row(w.maya, direct)).toMatchObject({ unread: 1, muted: false })
    expect(await unreadCount(db, w.maya.userId)).toBe(before - 2)
    expect(JSON.stringify(await db.query(`SELECT * FROM conversation_members WHERE user_id = $1 ORDER BY conversation_id`, [w.maya.userId]))).toBe(state)
    await as(w.maya)('messages.read', { threadId: w.groupId })
    expect((await row(w.maya, w.groupId)).unread).toBe(0)
  })
})
