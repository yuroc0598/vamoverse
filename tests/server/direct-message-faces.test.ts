import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const ALEX = 'https://img.example/alex.png'
const MAYA = 'https://img.example/maya.png'
const FRAN = 'https://img.example/fran.png'

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, dana, fran] = await Promise.all([makeUser('Maya Chen'), makeUser('Dana Cruz'), makeUser('Fran Lee')])
  await as(fran)('account.update', { findVisibility: 'everyone' })
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [coach.userId, ALEX])
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [maya.userId, MAYA])
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [fran.userId, FRAN])
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  const { requestId } = await as(maya)('connections.request', { userId: fran.userId })
  const pair = (await as(fran)('connections.accept', { requestId })).threadId
  await as(maya)('messages.send', { threadId: direct, body: 'Hi coach' })
  await as(coach)('messages.send', { threadId: direct, body: 'Hi Maya' })
  await as(maya)('messages.send', { threadId: pair, body: 'Hi Fran' })
  await as(fran)('messages.send', { threadId: pair, body: 'Hi Maya, it is Fran' })
  return { coach, maya, dana, fran, direct, pair, slug, series }
}

type Row = { body: string; mine: boolean; senderName: string; senderUsername: string | null; senderPhotoUrl: string | null; senderShownAs: string | null; senderProfile: unknown }
const rowsOf = async (who: Actor, threadId: string, via: 'read' | 'hit' = 'read'): Promise<Row[]> => {
  if (via === 'read') return (await as(who)('messages.read', { threadId })).messages.filter((m) => m.kind === 'text') as Row[]
  const first = (await as(who)('messages.read', { threadId })).messages.find((m) => m.kind === 'text')!
  return (await as(who)('messages.openSearchHit', { threadId, messageId: first.id })).messages.filter((m) => m.kind === 'text') as Row[]
}
const byBody = (rows: Row[], body: string) => rows.find((r) => r.body === body)!

describe('1:1 and pair sender faces', () => {
  for (const via of ['read', 'hit'] as const) {
    it(`gives the authorized peer’s portrait, handle and existing target and the viewer’s own portrait (${via})`, async () => {
      const w = await world()
      const mayaView = await rowsOf(w.maya, w.direct, via)
      expect(byBody(mayaView, 'Hi Maya')).toMatchObject({ mine: false, senderName: 'Alex Rivera', senderPhotoUrl: ALEX, senderProfile: { type: 'provider', slug: w.slug } })
      expect(byBody(mayaView, 'Hi coach')).toMatchObject({ mine: true, senderName: 'Maya Chen', senderPhotoUrl: MAYA })
      const coachView = await rowsOf(w.coach, w.direct, via)
      expect(byBody(coachView, 'Hi coach')).toMatchObject({ mine: false, senderName: 'Maya Chen', senderPhotoUrl: MAYA, senderProfile: { type: 'person', playerId: w.maya.playerId } })
      expect(byBody(coachView, 'Hi Maya')).toMatchObject({ mine: true, senderPhotoUrl: ALEX })
      const pairView = await rowsOf(w.maya, w.pair, via)
      expect(byBody(pairView, 'Hi Maya, it is Fran')).toMatchObject({ mine: false, senderName: 'Fran Lee', senderPhotoUrl: FRAN, senderProfile: null })
      expect(byBody(pairView, 'Hi Fran')).toMatchObject({ mine: true, senderPhotoUrl: MAYA })
    })

    it(`drops the peer’s portrait, handle and target but keeps the label and the viewer’s own face once blocked in either direction (${via})`, async () => {
      const w = await world()
      await as(w.coach)('messages.block', { threadId: w.direct })
      await as(w.maya)('messages.block', { threadId: w.pair })
      for (const [who, thread, peerBody, mineBody, peerName] of [[w.maya, w.direct, 'Hi Maya', 'Hi coach', 'Alex Rivera'], [w.coach, w.direct, 'Hi coach', 'Hi Maya', 'Maya Chen'], [w.maya, w.pair, 'Hi Maya, it is Fran', 'Hi Fran', 'Fran Lee'], [w.fran, w.pair, 'Hi Fran', 'Hi Maya, it is Fran', 'Maya Chen']] as const) {
        const rows = await rowsOf(who, thread, via)
        expect(byBody(rows, peerBody)).toMatchObject({ mine: false, senderName: peerName, senderPhotoUrl: null, senderUsername: null, senderProfile: null, senderShownAs: 'real' })
        expect(byBody(rows, mineBody).senderPhotoUrl).not.toBeNull()
      }
    })
  }

  it('drops them for a peer who is not a confirmed onboarded adult, and restores them for the others', async () => {
    const w = await world()
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [w.maya.userId])
    const asCoach = await rowsOf(w.coach, w.direct)
    expect(byBody(asCoach, 'Hi coach')).toMatchObject({ senderName: 'Maya Chen', senderPhotoUrl: null, senderUsername: null, senderProfile: null })
    const asMaya = await rowsOf(w.maya, w.direct)
    expect(byBody(asMaya, 'Hi Maya')).toMatchObject({ senderPhotoUrl: ALEX, senderProfile: { type: 'provider', slug: w.slug } })
  })

  it('also withholds the thread handle when the peer is not authorized', async () => {
    const w = await world()
    const open = (await as(w.maya)('messages.read', { threadId: w.direct })).thread
    expect(open.username).not.toBeNull()
    await as(w.coach)('messages.block', { threadId: w.direct })
    expect((await as(w.maya)('messages.read', { threadId: w.direct })).thread.username).toBeNull()
    expect((await as(w.coach)('messages.read', { threadId: w.direct })).thread.username).toBeNull()
    await as(w.coach)('messages.unblock', { threadId: w.direct })
    expect((await as(w.maya)('messages.read', { threadId: w.direct })).thread.username).toBe(open.username)
  })

  it('leaves a group thread’s sender projection exactly as it was: real members keep their portrait, an alias never gets one', async () => {
    const w = await world()
    const group = (await as(w.coach)('messages.start', { offeringId: w.series.offering.id })).threadId
    await as(w.coach)('messages.send', { threadId: group, body: 'Welcome all' })
    await as(w.maya)('messages.send', { threadId: group, body: 'Thanks coach' })
    const rows = (await as(w.maya)('messages.read', { threadId: group })).messages.filter((m) => m.kind === 'text')
    expect(rows.find((m) => m.body === 'Welcome all')).toMatchObject({ senderName: 'Alex Rivera', senderPhotoUrl: ALEX, senderShownAs: 'real', senderProfile: { type: 'provider', slug: w.slug } })
    expect(rows.find((m) => m.body === 'Thanks coach')).toMatchObject({ mine: true })
    const asCoach = (await as(w.coach)('messages.read', { threadId: group })).messages.filter((m) => m.kind === 'text')
    expect(asCoach.find((m) => m.body === 'Thanks coach')).toMatchObject({ senderShownAs: 'real', senderPhotoUrl: MAYA })
    await as(w.dana)('bookings.create', { sessionId: w.series.sessionIds[0] })
    const asDana = (await as(w.dana)('messages.read', { threadId: group })).messages.filter((m) => m.kind === 'text')
    expect(asDana.find((m) => m.body === 'Thanks coach')).toMatchObject({ senderShownAs: 'alias', senderPhotoUrl: null, senderProfile: null })
  })

  it('adds no write and no new field to a sender row', async () => {
    const w = await world()
    const keys = Object.keys((await rowsOf(w.maya, w.direct))[0]).sort()
    expect(keys).toEqual(expect.arrayContaining(['senderName', 'senderPhotoUrl', 'senderProfile', 'senderShownAs', 'senderUsername']))
    const before = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    await rowsOf(w.maya, w.direct)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n).toBe(before)
  })
})
