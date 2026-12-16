import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, tx } from '@/server/db'
import { syncMemberRows, syncMembers } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { recordBookingFirstJoin } from '@/server/modules/users/first-join'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
const PHOTO = 'https://photos.example.test/maya.jpg'
const pref = (who: Actor, on: boolean) => as(who)('account.update', { showNameInNewGroups: on })
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

const clinic = (coach: ProviderActor, extra: Record<string, unknown> = {}) => makeSeries(coach, {
  title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn(LA), 2))], endDate: addDays(todayIn(LA), 30), startTime: '18:00', ...extra })

async function world(extra: Record<string, unknown> = {}) {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [maya.userId, PHOTO])
  const series = await clinic(coach, extra)
  return { coach, maya, sam, series }
}

async function seenBy(viewer: Actor, threadId: string) {
  const { members } = await as(viewer)('messages.members', { threadId })
  return members.map((m: { label: string; photoUrl: string | null; shownAs: string; me: boolean }) => ({ label: m.label, photoUrl: m.photoUrl, shownAs: m.shownAs, me: m.me }))
}
const mayaRow = async (viewer: Actor, threadId: string, _maya: Actor) => {
  const rows = await seenBy(viewer, threadId)
  const real = rows.find((r) => r.label === 'Maya Chen')
  const alias = rows.filter((r) => !r.me && r.shownAs === 'alias')
  return { real, alias }
}
const stored = async (threadId: string, userId: string) => (await db.query<{ show_name: boolean; alias: string | null }>(`SELECT show_name, alias FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, userId]))[0]

describe('offering: the membership row takes the first-join decision, whenever it is created', () => {
  it('joined ON, saved OFF before the first Chat read: the join-time choice is kept and others see the real name and photo', async () => {
    const w = await world()
    await pref(w.maya, true)
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await pref(w.maya, false)
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    const view = await mayaRow(w.sam, threadId, w.maya)
    expect(view.real).toMatchObject({ label: 'Maya Chen', photoUrl: PHOTO, shownAs: 'real' })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(true)
  })

  it('joined OFF, saved ON before the first Chat read: stays on the alias, no real name or photo projected', async () => {
    const w = await world()
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await pref(w.maya, true)
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    const view = await mayaRow(w.sam, threadId, w.maya)
    expect(view.real).toBeUndefined()
    expect(JSON.stringify(await as(w.sam)('messages.members', { threadId }))).not.toContain(PHOTO)
    expect(JSON.stringify(await as(w.sam)('messages.members', { threadId }))).not.toContain('Maya Chen')
    const row = await stored(threadId, w.maya.userId)
    expect(row.show_name).toBe(false)
    expect(row.alias).toBeTruthy()
  })

  it('requested while ON, saved OFF, then approved: alias, no real name or photo', async () => {
    const w = await world({ levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5 })
    await pref(w.maya, true)
    const request = await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await pref(w.maya, false)
    await as(w.coach)('bookings.approve', { bookingId: request.booking.id })
    await as(w.sam)('players.update', { playerId: w.sam.playerId, ntrp: 4 })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    const view = await mayaRow(w.sam, threadId, w.maya)
    expect(view.real).toBeUndefined()
    expect(JSON.stringify(await as(w.sam)('messages.members', { threadId }))).not.toContain(PHOTO)
  })

  it('a member with no first-join decision (history unavailable) stays on the alias even with the setting on now', async () => {
    const w = await world()
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await db.query(`DELETE FROM chat_first_join`)
    await pref(w.maya, true)
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(false)
    expect((await mayaRow(w.sam, threadId, w.maya)).real).toBeUndefined()
  })

  it('a parent with a child-linked source stays on the alias even if the decision says on; hosts are never decided here', async () => {
    const w = await world()
    const dana = await makeUser('Dana Cruz')
    const kid = await addKid(dana, 'Leo Cruz')
    await pref(dana, true)
    await as(dana)('bookings.create', { sessionId: w.series.sessionIds[0], playerIds: [kid.id] })
    await as(dana)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(dana)('bookings.create', { sessionId: w.series.sessionIds[1], playerIds: [kid.id] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await db.query(`UPDATE chat_first_join SET show_name = true WHERE user_id = $1`, [dana.userId])
    await db.query(`INSERT INTO chat_first_join (user_id, kind, source_id, show_name) VALUES ($1, 'offering', $2, true)`, [w.coach.userId, w.series.offering.id])
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    expect((await stored(threadId, dana.userId)).show_name).toBe(false)
    expect((await stored(threadId, w.coach.userId)).show_name).toBe(false)
  })

  it('each chat takes the decision of its own offering, never another one of the same account', async () => {
    const w = await world()
    const other = await clinic(w.coach, { title: 'Morning Clinic', startTime: '10:00' })
    await pref(w.maya, true)
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await pref(w.maya, false)
    await as(w.maya)('bookings.create', { sessionId: other.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: other.sessionIds[0] })
    const first = (await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })).threadId
    const second = (await as(w.coach)('messages.start', { sessionId: other.sessionIds[0] })).threadId
    expect((await stored(first, w.maya.userId)).show_name).toBe(true)
    expect((await stored(second, w.maya.userId)).show_name).toBe(false)
    expect((await mayaRow(w.sam, first, w.maya)).real).toMatchObject({ label: 'Maya Chen' })
    expect((await mayaRow(w.sam, second, w.maya)).real).toBeUndefined()
  })

  it('blocked at admission, saved off, then unblocked and read: no stale on, alias', async () => {
    const w = await world()
    await pref(w.maya, true)
    const bookingId = await forceBooking(w.series.sessionIds[0], w.maya)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    await recordBookingFirstJoin(db, bookingId, 'requested')
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await pref(w.maya, false)
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [w.coach.providerId, w.maya.userId])
    await pref(w.maya, true)
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(false)
    expect((await mayaRow(w.sam, threadId, w.maya)).real).toBeUndefined()
  })

  it('joined ON, then blocked and unblocked before the first read: the join-time choice is kept, exactly as a retained membership row would keep it', async () => {
    const w = await world()
    await pref(w.maya, true)
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId])
    await pref(w.maya, false)
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    expect(await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL`, [threadId, w.maya.userId])).toHaveLength(0)
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [w.coach.providerId, w.maya.userId])
    await as(w.sam)('messages.members', { threadId })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(true)
  })

  it('rows-only path: syncMemberRows inside a transaction inserts members with their own decision, leaves every alias column empty, and never needs the allocator', async () => {
    const w = await world()
    await pref(w.maya, true)
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, w.coach.userId])
    await db.query(`CREATE FUNCTION no_alias_writes() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.alias IS DISTINCT FROM OLD.alias OR NEW.alias_noun IS DISTINCT FROM OLD.alias_noun THEN RAISE EXCEPTION 'alias writes unavailable'; END IF; RETURN NEW; END $$`)
    await db.query(`CREATE TRIGGER no_alias_writes_t BEFORE UPDATE ON conversation_members FOR EACH ROW EXECUTE FUNCTION no_alias_writes()`)
    try {
      await pref(w.maya, false)
      await syncMemberRows(db, threadId, 'offering')
      expect((await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND alias IS NOT NULL AND user_id <> $2`, [threadId, w.coach.userId])).length).toBe(0)
      await db.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, w.coach.userId])
      await tx(async (t) => { await syncMemberRows(t, threadId, 'offering') })
      const rows = await db.query<{ user_id: string; show_name: boolean; alias: string | null; alias_noun: string | null }>(
        `SELECT user_id, show_name, alias, alias_noun FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2`, [threadId, w.coach.userId])
      expect(rows).toHaveLength(2)
      for (const row of rows) expect([row.alias, row.alias_noun]).toEqual([null, null])
      expect(rows.find((r) => r.user_id === w.maya.userId)!.show_name).toBe(true)
      expect(rows.find((r) => r.user_id === w.sam.userId)!.show_name).toBe(false)
      await expect(tx(async (t) => { await syncMembers(t, threadId, 'offering') })).rejects.toThrow(/inside a transaction use syncMemberRows/)
    } finally {
      await db.query(`DROP TRIGGER no_alias_writes_t ON conversation_members`)
      await db.query(`DROP FUNCTION no_alias_writes()`)
    }
  })

  it('a decision of on is ignored when the account no longer has persisted adult standing', async () => {
    const w = await world()
    await pref(w.maya, true)
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [w.maya.userId])
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(false)
    expect((await mayaRow(w.sam, threadId, w.maya)).real).toBeUndefined()
  })

  it('duplicate materialization and rejoin never rewrite a row; an override survives every later sync', async () => {
    const w = await world()
    await pref(w.maya, true)
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    const { threadId } = await as(w.coach)('messages.start', { sessionId: w.series.sessionIds[0] })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(true)
    await as(w.maya)('messages.setShowName', { threadId, show: false })
    await pref(w.maya, true)
    await db.query(`UPDATE chat_first_join SET show_name = true WHERE user_id = $1`, [w.maya.userId])
    for (let i = 0; i < 3; i++) await syncMembers(db, threadId, 'offering')
    await Promise.all([syncMembers(db, threadId, 'offering'), syncMembers(db, threadId, 'offering')])
    expect(await db.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [threadId, w.maya.userId])).toHaveLength(1)
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(false)
    await db.query(`UPDATE conversation_members SET left_at = now(), left_by_sync = true WHERE conversation_id = $1 AND user_id = $2`, [threadId, w.maya.userId])
    await syncMembers(db, threadId, 'offering')
    expect(await stored(threadId, w.maya.userId)).toMatchObject({ show_name: false })
    expect((await mayaRow(w.sam, threadId, w.maya)).real).toBeUndefined()
  })
})

describe('student group: removal and re-add', () => {
  async function groupWorld() {
    const w = await world()
    await as(w.maya)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await as(w.sam)('bookings.create', { sessionId: w.series.sessionIds[0] })
    await db.query(`DELETE FROM chat_first_join`)
    return w
  }

  it('delete and re-add after the migration: the current setting is never applied as a new join, the first-join choice and other overrides stay', async () => {
    const w = await groupWorld()
    await pref(w.maya, true)
    const { groupId, threadId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.maya.playerId!, w.sam.playerId!] })
    await as(w.maya)('messages.members', { threadId })
    expect((await mayaRow(w.sam, threadId, w.maya)).real).toMatchObject({ label: 'Maya Chen', photoUrl: PHOTO })
    await as(w.coach)('groups.remove', { groupId, playerIds: [w.maya.playerId!, w.sam.playerId!] })
    await pref(w.sam, true)
    await as(w.coach)('groups.add', { groupId, playerIds: [w.maya.playerId!, w.sam.playerId!] })
    await as(w.maya)('messages.members', { threadId })
    expect((await stored(threadId, w.sam.userId)).show_name).toBe(false)
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(true)
    expect(JSON.stringify(await as(w.maya)('messages.members', { threadId }))).not.toContain('Sam Okafor')
    await as(w.maya)('messages.setShowName', { threadId, show: false })
    await as(w.coach)('groups.remove', { groupId, playerIds: [w.maya.playerId!] })
    await as(w.coach)('groups.add', { groupId, playerIds: [w.maya.playerId!] })
    await as(w.sam)('messages.members', { threadId })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(false)
  })

  it('a member deleted before the migration (no tombstone possible) and added after: never a new on, alias kept', async () => {
    const w = await groupWorld()
    const { groupId, threadId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.sam.playerId!] })
    await db.query(`DELETE FROM chat_first_join`)
    await db.query(`UPDATE student_groups SET created_at = created_at - interval '400 days' WHERE id = $1`, [groupId])
    await db.query(`UPDATE schema_migrations SET applied_at = now() WHERE version = '0070_chat_first_join.sql'`)
    await pref(w.maya, true)
    await as(w.coach)('groups.add', { groupId, playerIds: [w.maya.playerId!] })
    await as(w.sam)('messages.members', { threadId })
    expect((await stored(threadId, w.maya.userId)).show_name).toBe(false)
    expect((await mayaRow(w.sam, threadId, w.maya)).real).toBeUndefined()
    expect(JSON.stringify(await as(w.sam)('messages.members', { threadId }))).not.toContain(PHOTO)
  })
})
