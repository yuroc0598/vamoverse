import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { deleteAccount } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  const group = (await as(coach)('messages.start', { offeringId: series.offering.id })).threadId
  await as(maya)('messages.send', { threadId: direct, body: 'Maya says hi' })
  await as(coach)('messages.send', { threadId: direct, body: 'Coach says hi' })
  await as(maya)('messages.send', { threadId: group, body: 'Maya in group' })
  await as(sam)('messages.send', { threadId: group, body: 'Sam in group' })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  return { coach, maya, sam, series, direct, group, slug }
}

type W = Awaited<ReturnType<typeof world>>
const clearBookings = (who: Actor) => db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [who.userId])
const clearCoachBookings = (w: W) => db.query(`UPDATE bookings SET status = 'cancelled' WHERE provider_id = $1`, [w.coach.providerId])
const fromSender = async (who: Actor, threadId: string, body: string) => (await as(who)('messages.read', { threadId })).messages.find((m) => m.body === body)!
const deletedAt = async (who: Actor) => (await db.query<{ deletedAt: Date | null }>(`SELECT deleted_at AS "deletedAt" FROM users WHERE id = $1`, [who.userId]))[0].deletedAt
const messageRows = () => db.query<{ id: string; body: string }>(`SELECT id, body FROM messages ORDER BY id`)

describe('the stored deletion fact and profile targets', () => {
  it('a client deleted through account.delete loses the person target everywhere it was offered, and the fact is set only for that account', async () => {
    const w = await world()
    expect(await fromSender(w.coach, w.direct, 'Maya says hi')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'person', playerId: w.maya.playerId } })
    expect(await fromSender(w.coach, w.group, 'Maya in group')).toMatchObject({ senderProfile: { type: 'person', playerId: w.maya.playerId } })
    const before = await messageRows()
    await clearBookings(w.maya)
    await as(w.maya)('account.delete', { confirm: 'DELETE' })
    expect(await deletedAt(w.maya)).toBeInstanceOf(Date)
    expect(await deletedAt(w.sam)).toBeNull()
    expect(await deletedAt(w.coach)).toBeNull()
    expect((await fromSender(w.coach, w.direct, 'Maya says hi')).senderProfile).toBeNull()
    expect((await fromSender(w.coach, w.group, 'Maya in group')).senderProfile).toBeNull()
    expect(await fromSender(w.coach, w.group, 'Sam in group')).toMatchObject({ senderProfile: { type: 'person', playerId: w.sam.playerId } })
    expect(await messageRows()).toEqual(before)
    expect((await as(w.coach)('messages.threads', {})).find((t) => t.id === w.direct)).toMatchObject({ title: 'Deleted user' })
    expect((await as(w.coach)('messages.read', { threadId: w.direct })).thread.title).toBe('Deleted user')
  })

  it('a provider deleted through account.delete loses the provider target for the people who still read its messages', async () => {
    const w = await world()
    expect(await fromSender(w.maya, w.direct, 'Coach says hi')).toMatchObject({ senderProfile: { type: 'provider', slug: w.slug } })
    const before = await messageRows()
    await clearCoachBookings(w)
    await as(w.coach)('account.delete', { confirm: 'DELETE' })
    expect(await deletedAt(w.coach)).toBeInstanceOf(Date)
    expect((await fromSender(w.maya, w.direct, 'Coach says hi')).senderProfile).toBeNull()
    expect(await messageRows()).toEqual(before)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM providers WHERE user_id = $1`, [w.coach.userId]))[0].n).toBe(1)
  })

  it('keeps the first successful deletion timestamp when the delete runs again', async () => {
    const w = await world()
    await clearBookings(w.maya)
    await as(w.maya)('account.delete', { confirm: 'DELETE' })
    const first = await deletedAt(w.maya)
    expect(first).toBeInstanceOf(Date)
    await db.query(`SELECT pg_sleep(0.05)`)
    await deleteAccount(db, w.maya)
    expect((await deletedAt(w.maya))!.getTime()).toBe(first!.getTime())
  })

  it('a refused deletion and a rolled-back deletion do not set the fact or change any identity', async () => {
    const w = await world()
    await expect(as(w.maya)('account.delete', { confirm: 'DELETE' })).rejects.toMatchObject({ code: 'conflict' })
    expect(await deletedAt(w.maya)).toBeNull()
    await clearBookings(w.maya)
    await db.query(`CREATE FUNCTION abort_after_flag() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'abort after the flag'; END $$`)
    await db.query(`CREATE TRIGGER abort_after_flag BEFORE DELETE ON devices FOR EACH STATEMENT EXECUTE FUNCTION abort_after_flag()`)
    try {
      await expect(as(w.maya)('account.delete', { confirm: 'DELETE' })).rejects.toThrow()
    } finally {
      await db.query(`DROP TRIGGER abort_after_flag ON devices`)
      await db.query(`DROP FUNCTION abort_after_flag()`)
    }
    expect(await deletedAt(w.maya)).toBeNull()
    expect((await db.query<{ name: string }>(`SELECT display_name AS name FROM users WHERE id = $1`, [w.maya.userId]))[0].name).toBe('Maya Chen')
    expect(await fromSender(w.coach, w.direct, 'Maya says hi')).toMatchObject({ senderProfile: { type: 'person', playerId: w.maya.playerId } })
  })

  it('infers nothing from names, slugs or emails: an account that only looks anonymized, with no stored fact, keeps its targets', async () => {
    const w = await world()
    await db.query(`UPDATE users SET display_name = 'Deleted user', username = 'deleted_abc', email = 'deleted+' || id || '@invalid' WHERE id = $1`, [w.maya.userId])
    await db.query(`UPDATE providers SET slug = 'deleted-abcdef' WHERE user_id = $1`, [w.coach.userId])
    expect(await fromSender(w.coach, w.direct, 'Maya says hi')).toMatchObject({ senderProfile: { type: 'person', playerId: w.maya.playerId } })
    expect(await fromSender(w.maya, w.direct, 'Coach says hi')).toMatchObject({ senderProfile: { type: 'provider', slug: 'deleted-abcdef' } })
  })

  it('leaves ordinary messages, thread reads and the public profile data untouched', async () => {
    const w = await world()
    const publicBefore = JSON.stringify(await db.query(`SELECT id, slug, listed FROM providers ORDER BY id`))
    await clearBookings(w.sam)
    await as(w.sam)('account.delete', { confirm: 'DELETE' })
    expect(JSON.stringify(await db.query(`SELECT id, slug, listed FROM providers ORDER BY id`))).toBe(publicBefore)
    const read = await as(w.coach)('messages.read', { threadId: w.group })
    expect(read.messages.map((m) => m.body)).toEqual(expect.arrayContaining(['Maya in group', 'Sam in group']))
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE body = 'Sam in group'`))[0].n).toBe(1)
  })
})
