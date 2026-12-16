import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const read = (who: Actor) => as(who)('account.get', {})
const write = (who: Actor, value: unknown) => as(who)('account.update', { showNameInNewGroups: value } as never)

const rowOf = async (userId: string) => (await db.query<Record<string, unknown>>(`SELECT * FROM users WHERE id = $1`, [userId]))[0]
const counts = async () => (await db.query<{ n: number }>(`SELECT (SELECT count(*) FROM conversation_members)::int + (SELECT count(*) FROM conversations)::int + (SELECT count(*) FROM notifications)::int + (SELECT count(*) FROM messages)::int + (SELECT count(*) FROM players)::int + (SELECT count(*) FROM bookings)::int AS n`))[0].n

describe('account.get / account.update: show my name and photo in new groups', () => {
  it('reads false by default, always as a boolean, beside every existing key and independent of Find', async () => {
    const me = await makeUser('Maya Chen')
    const account = await read(me)
    expect(account.showNameInNewGroups).toBe(false)
    expect(Object.keys(account).sort()).toEqual(['aboutMe', 'city', 'displayName', 'email', 'emailNotifications', 'findVisibility', 'notifyEmail', 'notifyPush', 'notifySms', 'phone', 'phoneText', 'phoneVerified', 'phoneVerifiedAt', 'photoUrl', 'playerId', 'showNameInNewGroups', 'timezone', 'username'])
    expect(account.findVisibility).toBe('everyone')
  })

  it('can be written alone, returns the unchanged actor shape, and the persisted value is what a re-read returns', async () => {
    const me = await makeUser('Maya Chen')
    const actor = await write(me, true)
    expect(actor).toMatchObject({ userId: me.userId, adultConfirmed: true })
    expect(Object.keys(actor as object)).not.toContain('showNameInNewGroups')
    expect((await read(me)).showNameInNewGroups).toBe(true)
    expect((await rowOf(me.userId)).show_name_in_new_groups).toBe(true)
    await write(me, false)
    expect((await read(me)).showNameInNewGroups).toBe(false)
    await write(me, false)
    expect((await read(me)).showNameInNewGroups).toBe(false)
  })

  it('combines with other fields and never moves Find or the other preferences', async () => {
    const me = await makeUser('Maya Chen')
    await as(me)('account.update', { findVisibility: 'connections', showNameInNewGroups: true, notifySms: false })
    const first = await read(me)
    expect(first).toMatchObject({ findVisibility: 'connections', showNameInNewGroups: true, notifySms: false })
    await as(me)('account.update', { findVisibility: 'everyone' })
    expect(await read(me)).toMatchObject({ findVisibility: 'everyone', showNameInNewGroups: true })
    await write(me, false)
    expect(await read(me)).toMatchObject({ findVisibility: 'everyone', showNameInNewGroups: false, notifySms: false })
  })

  it('changes only the one column and the updated stamp: no other account, player, membership, notification or booking row', async () => {
    const [me, other] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const before = { me: await rowOf(me.userId), other: await rowOf(other.userId), n: await counts() }
    await write(me, true)
    const after = { me: await rowOf(me.userId), other: await rowOf(other.userId), n: await counts() }
    const changed = Object.keys(after.me).filter((k) => JSON.stringify(before.me[k]) !== JSON.stringify(after.me[k])).sort()
    expect(changed).toEqual(['show_name_in_new_groups', 'updated_at'])
    expect(after.other).toEqual(before.other)
    expect(after.n).toBe(before.n)
  })

  it('refuses a non-boolean and leaves the value alone', async () => {
    const me = await makeUser('Maya Chen')
    for (const bad of ['true', 1, null]) await expect(write(me, bad)).rejects.toMatchObject({ status: 400 })
    expect((await read(me)).showNameInNewGroups).toBe(false)
  })

  it('uses the same fences as Find: unauthenticated, unverified phone and unfinished setup are refused and nothing changes', async () => {
    await expect(write(null as never, true)).rejects.toMatchObject({ status: 401 })
    const unverified = await makeUser('Rae Outsider', { onboard: false, verified: false })
    await expect(write(unverified, true)).rejects.toMatchObject({ status: 403, details: { reason: 'phone_not_verified' } })
    const fresh = await makeUser('Dana Cruz', { onboard: false })
    await expect(write(fresh, true)).rejects.toMatchObject({ status: 403, details: { reason: 'setup_required' } })
    expect((await rowOf(unverified.userId)).show_name_in_new_groups).toBe(false)
    expect((await rowOf(fresh.userId)).show_name_in_new_groups).toBe(false)
  })

  it('enabling needs adult confirmation on the persisted row inside the transaction, not the actor snapshot; disabling is always allowed', async () => {
    const me = await makeUser('Maya Chen')
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [me.userId])
    await expect(write(me, true)).rejects.toMatchObject({ status: 403, details: { reason: 'setup_required' } })
    expect((await rowOf(me.userId)).show_name_in_new_groups).toBe(false)
    await db.query(`UPDATE users SET adult_confirmed_at = now(), show_name_in_new_groups = true WHERE id = $1`, [me.userId])
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [me.userId])
    await write(me, false)
    expect((await rowOf(me.userId)).show_name_in_new_groups).toBe(false)
    await db.query(`UPDATE users SET adult_confirmed_at = now(), onboarded_at = NULL WHERE id = $1`, [me.userId])
    await expect(write(me, true)).rejects.toMatchObject({ status: 403 })
    await db.query(`UPDATE users SET onboarded_at = now(), deleted_at = now() WHERE id = $1`, [me.userId])
    await expect(write(me, true)).rejects.toMatchObject({ status: 403 })
  })

  it('has no managed-child surface: a child has no account row, and a parent’s switch never touches a child player', async () => {
    const parent = await makeUser('Dana Cruz')
    const kid = await as(parent)('family.addJunior', { displayName: 'Leo Cruz', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    expect(await db.query(`SELECT 1 FROM users WHERE id = $1`, [kid.id])).toHaveLength(0)
    const kidBefore = (await db.query(`SELECT * FROM players WHERE id = $1`, [kid.id]))[0]
    await write(parent, true)
    expect((await db.query(`SELECT * FROM players WHERE id = $1`, [kid.id]))[0]).toEqual(kidBefore)
    expect((await read(parent)).showNameInNewGroups).toBe(true)
  })

  it('does not rewrite an existing membership or a per-group override', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00' })
    for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
    const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
    await as(sam)('messages.setShowName', { threadId, show: true })
    await as(maya)('messages.members', { threadId })
    const rows = () => db.query(`SELECT user_id, show_name, alias, alias_noun, left_at, joined_at FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [threadId])
    const before = await rows()
    await write(maya, true)
    await write(sam, false)
    await write(maya, false)
    await write(maya, true)
    expect(await rows()).toEqual(before)
    expect((await as(sam)('messages.members', { threadId })).showName).toBe(true)
    expect((await as(maya)('messages.members', { threadId })).showName).toBe(false)
  })
})
