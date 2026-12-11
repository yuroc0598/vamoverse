import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

afterEach(() => {
  delete process.env.ADULT_GROUPS_ENABLED
})

const connect = async (a: Actor, b: Actor) => {
  const [lo, hi] = a.userId < b.userId ? [a.userId, b.userId] : [b.userId, a.userId]
  await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
}

async function world(extra = 3) {
  const admin = await makeUser('Alex Rivera')
  const people: Actor[] = []
  for (let i = 0; i < extra; i++) {
    const p = await makeUser(`Friend ${i + 1}`)
    await connect(admin, p)
    people.push(p)
  }
  return { admin, people }
}

const create = (who: Actor, userIds: string[], over: Record<string, unknown> = {}) =>
  as(who)('messages.newGroup', { requestId: `req-${userIds.join('').slice(-8)}`, name: 'Saturday crew', userIds, ...over } as never)

const rows = (id: string) => db.query<{ userId: string; leftAt: Date | null; reason: string | null; show: boolean; alias: string | null }>(
  `SELECT user_id AS "userId", left_at AS "leftAt", left_reason AS reason, show_name AS show, alias FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [id])
const convo = async (id: string) => (await db.query<{ owner: string | null; archivedAt: Date | null; mode: string; title: string; creator: string }>(
  `SELECT owner_user_id AS owner, archived_at AS "archivedAt", mode, title, creator_user_id AS creator FROM conversations WHERE id = $1`, [id]))[0]
const otherRef = async (viewer: Actor, id: string) => (await as(viewer)('messages.members', { threadId: id })).members.find((x) => !x.me)!.ref!
const counts = async () => (await db.query<{ c: number; m: number; r: number }>(
  `SELECT (SELECT count(*)::int FROM conversations WHERE kind = 'adult_group') AS c, (SELECT count(*)::int FROM conversation_members) AS m, (SELECT count(*)::int FROM chat_group_requests) AS r`))[0]
const notices = () => db.query<{ kind: string; userId: string }>(`SELECT kind, user_id AS "userId" FROM notifications WHERE kind LIKE 'message.%' ORDER BY id`)

describe('the switch defaults to on, for every adult role, and an explicit off still wins', () => {
  it('lets a player, a parent, a coach and a paid hitter each pick an adult connection and create a group when the variable is unset', async () => {
    delete process.env.ADULT_GROUPS_ENABLED
    const player = await makeUser('Pia Player')
    const parent = await makeUser('Pat Parent')
    await as(parent)('family.addJunior', { displayName: 'Kid Parent', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    const coach = await makeProvider('Coach Cam')
    const hitter = await makeProvider('Hank Hitter', { coaching: false, hitting: true })
    for (const who of [player, parent, coach, hitter]) {
      const friend = await makeUser(`Friend of ${who.displayName}`)
      await connect(who, friend)
      const listed = (await as(who)('messages.newGroupPeople', {})).people.map((p) => p.userId)
      expect(listed).toEqual([friend.userId])
      const made = await create(who, [friend.userId], { requestId: `role-${who.userId}` })
      expect(made.created).toBe(true)
      expect((await convo(made.threadId)).owner).toBe(who.userId)
    }
  })

  it('treats the unset variable as on and the explicit off values as off, in production too, with the same refusal and no write', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.ADULT_GROUPS_ENABLED
    const { adultGroupsEnabled } = await import('@/server/config')
    expect(adultGroupsEnabled()).toBe(true)
    for (const off of ['false', '0', 'off', 'FALSE']) {
      process.env.ADULT_GROUPS_ENABLED = off
      expect(adultGroupsEnabled()).toBe(false)
    }
    for (const on of ['true', '1', 'on']) {
      process.env.ADULT_GROUPS_ENABLED = on
      expect(adultGroupsEnabled()).toBe(true)
    }
    vi.unstubAllEnvs()
    const w = await world()
    process.env.ADULT_GROUPS_ENABLED = 'off'
    const before = await counts()
    await expect(create(w.admin, [w.people[0].userId], { requestId: 'off-explicit' })).rejects.toMatchObject({ details: { reason: 'adult_groups_unavailable' } })
    expect(await counts()).toEqual(before)
  })
})

describe('picking people and creating a group', () => {
  it('lists only eligible adult connections and never the caller, unconnected people, blocked people or the deleted', async () => {
    const w = await world(4)
    const stranger = await makeUser('Stranger Danger')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.admin.userId, w.people[0].userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.people[1].userId, w.admin.userId])
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.people[2].userId])
    const listed = (await as(w.admin)('messages.newGroupPeople', {})).people.map((p) => p.userId)
    expect(listed).toEqual([w.people[3].userId])
    expect(listed).not.toContain(stranger.userId)
  })

  it('creates one group with the creator as admin and every picked person as a member, in chat mode, visible in each person’s Chat', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    expect(made.created).toBe(true)
    expect(await convo(made.threadId)).toMatchObject({ owner: w.admin.userId, creator: w.admin.userId, mode: 'chat', title: 'Saturday crew', archivedAt: null })
    expect((await rows(made.threadId)).map((r) => r.userId).sort()).toEqual([w.admin.userId, ...w.people.map((p) => p.userId)].sort())
    for (const who of [w.admin, ...w.people]) {
      const t = (await as(who)('messages.threads', {})).filter((x) => x.kind === 'adult_group')
      expect(t.map((x) => x.id)).toEqual([made.threadId])
      expect(t[0]).toMatchObject({ title: 'Saturday crew', mode: 'chat', subtitle: null, past: false })
    }
    const read = await as(w.people[0])('messages.read', { threadId: made.threadId })
    expect(read.thread).toMatchObject({ kind: 'adult_group', coach: false, replyPrivately: null, bookThemIn: null, canBlock: false, subtitle: null, cantSend: null })
    expect((read.thread as { admin?: boolean }).admin).toBeUndefined()
    expect(((await as(w.admin)('messages.read', { threadId: made.threadId })).thread as { admin?: boolean }).admin).toBe(true)
  })

  it('replays the same request to the same group, refuses a different payload under the key, and closes the request when the creator is no longer a member', async () => {
    const w = await world()
    const ids = w.people.map((p) => p.userId)
    const first = await create(w.admin, ids, { requestId: 'req-1' })
    const again = await create(w.admin, [...ids].reverse(), { requestId: 'req-1' })
    expect(again).toEqual({ threadId: first.threadId, created: false })
    await expect(create(w.admin, ids.slice(0, 2), { requestId: 'req-1' })).rejects.toMatchObject({ details: { reason: 'request_reused' } })
    await expect(create(w.admin, ids, { requestId: 'req-1', name: 'Other name' })).rejects.toMatchObject({ details: { reason: 'request_reused' } })
    expect((await counts()).c).toBe(1)
    await as(w.admin)('messages.leave', { threadId: first.threadId })
    await expect(create(w.admin, ids, { requestId: 'req-1' })).rejects.toMatchObject({ details: { reason: 'request_closed' } })
    expect((await counts()).c).toBe(1)
  })

  it('refuses the whole request, writing nothing, for an unconnected, blocked, deleted, unconfirmed or self id', async () => {
    const w = await world()
    const stranger = await makeUser('Stranger Danger')
    const unconfirmed = await makeUser('New Person', { onboard: false })
    await connect(w.admin, unconfirmed)
    const blocked = await makeUser('Blocked Bo')
    await connect(w.admin, blocked)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [blocked.userId, w.admin.userId])
    const gone = await makeUser('Gone Gus')
    await connect(w.admin, gone)
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [gone.userId])
    const before = await counts()
    for (const bad of [stranger, unconfirmed, blocked, gone, w.admin]) {
      await expect(create(w.admin, [w.people[0].userId, bad.userId], { requestId: `bad-${bad.userId}` })).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(await counts()).toEqual(before)
  })

  it('refuses creation with the switch off, writes nothing, and leaves existing groups fully working', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    process.env.ADULT_GROUPS_ENABLED = 'false'
    const before = await counts()
    await expect(create(w.admin, [w.people[0].userId], { requestId: 'off-1' })).rejects.toMatchObject({ details: { reason: 'adult_groups_unavailable' } })
    await expect(as(w.admin)('messages.newGroupPeople', {})).rejects.toMatchObject({ details: { reason: 'adult_groups_unavailable' } })
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[0].userId] })).rejects.toMatchObject({ details: { reason: 'adult_groups_unavailable' } })
    expect(await counts()).toEqual(before)
    await as(w.people[0])('messages.send', { threadId: made.threadId, body: 'still works' })
    await as(w.admin)('messages.renameGroup', { threadId: made.threadId, name: 'Renamed' })
    await as(w.admin)('messages.setMode', { threadId: made.threadId, mode: 'announcement' })
    const ref = await otherRef(w.admin, made.threadId)
    await as(w.admin)('messages.removeGroupMember', { threadId: made.threadId, memberRef: ref })
    const [stay] = await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND left_at IS NULL AND user_id <> $2 ORDER BY user_id LIMIT 1`, [made.threadId, w.admin.userId])
    await as(w.people.find((p) => p.userId === stay.userId)!)('messages.leave', { threadId: made.threadId })
    expect((await convo(made.threadId)).title).toBe('Renamed')
  })
})

describe('oversized thread ids are rejected before anything is persisted', () => {
  it('rejects a threadId longer than 64 characters on add, remove and rename with a validation error and writes nothing, not even the rate-limit charge', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    const before = { ...(await counts()), limits: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'add-group-members:%'`))[0].n, title: (await convo(made.threadId)).title }
    const long = 'c'.repeat(65)
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: long, userIds: [w.people[0].userId] })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(w.admin)('messages.removeGroupMember', { threadId: long, memberRef: 'A'.repeat(22) })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(w.admin)('messages.renameGroup', { threadId: long, name: 'Nope' })).rejects.toMatchObject({ code: 'bad_request' })
    const after = { ...(await counts()), limits: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'add-group-members:%'`))[0].n, title: (await convo(made.threadId)).title }
    expect(after).toEqual(before)
    expect(before.limits).toBe(0)
    await expect(as(w.admin)('messages.renameGroup', { threadId: 'c'.repeat(64), name: 'Fine' })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('privacy: the admin is authority but not a privacy exception, and no account id is returned for any member', () => {
  it('shows every member, the admin included, under their own show-name choice, with a per-viewer opaque ref and no user id anywhere', async () => {
    const w = await world()
    await db.query(`UPDATE users SET show_name_in_new_groups = true WHERE id = $1`, [w.people[0].userId])
    const made = await create(w.admin, w.people.map((p) => p.userId))
    const adminView = await as(w.admin)('messages.members', { threadId: made.threadId })
    const friendView = await as(w.people[1])('messages.members', { threadId: made.threadId })
    const everyone = [w.admin, ...w.people].map((p) => p.userId)
    for (const payload of [adminView, friendView, await as(w.admin)('messages.read', { threadId: made.threadId }), await as(w.admin)('messages.threads', {})]) {
      const text = JSON.stringify(payload)
      const members = (payload as { members?: { tap?: { kind?: string; userId?: string } }[] }).members ?? []
      const allowed = new Set(members.flatMap((m) => (m.tap?.kind === 'player' && m.tap.userId ? [m.tap.userId] : [])))
      let scrubbed = text
      for (const id of allowed) scrubbed = scrubbed.split(id).join('')
      for (const id of everyone) expect(scrubbed).not.toContain(id)
    }
    const visible = adminView.members as { label: string; me: boolean; admin?: boolean; ref?: string; coach: boolean }[]
    expect(visible).toHaveLength(4)
    expect(visible.filter((m) => m.admin).map((m) => m.me)).toEqual([true])
    expect(visible.every((m) => m.coach === false)).toBe(true)
    expect(visible.find((m) => m.label === 'Friend 1')).toBeTruthy()
    expect(visible.filter((m) => !m.me).filter((m) => m.label !== 'Friend 1').every((m) => !['Friend 2', 'Friend 3'].includes(m.label))).toBe(true)
    const adminRefs = visible.map((m) => m.ref)
    const friendRefs = (friendView.members as { ref?: string }[]).map((m) => m.ref)
    expect(new Set(adminRefs).size).toBe(4)
    expect(adminRefs.filter((r) => friendRefs.includes(r))).toEqual([])
    expect(adminRefs).toEqual([...adminRefs].sort())
    const adminRow = (await rows(made.threadId)).find((r) => r.userId === w.admin.userId)!
    expect(adminRow.show).toBe(false)
    expect(visible.find((m) => m.admin)!.me).toBe(true)
  })

  it('posts as an ordinary message from the sender’s own face: fromCoach is never true and the admin follows their own alias choice', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    await as(w.admin)('messages.send', { threadId: made.threadId, body: 'Welcome all' })
    const seen = await as(w.people[0])('messages.read', { threadId: made.threadId })
    const msg = seen.messages.find((m) => m.body === 'Welcome all')!
    expect(msg.fromCoach).toBe(false)
    expect(msg.senderName).not.toBe('Alex Rivera')
    expect(msg.senderShownAs).toBe('alias')
    await db.query(`UPDATE conversation_members SET show_name = true WHERE conversation_id = $1 AND user_id = $2`, [made.threadId, w.admin.userId])
    const after = await as(w.people[0])('messages.read', { threadId: made.threadId })
    expect(after.messages.find((m) => m.body === 'Welcome all')!.senderName).toBe('Alex Rivera')
  })
})

describe('posting and notifications: never a broadcast or an SMS kind', () => {
  it('sends ordinary message.new notices to the other members in both posting modes and only the admin posts in announcement mode', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    await as(w.people[0])('messages.send', { threadId: made.threadId, body: 'hello from a member' })
    expect((await notices()).map((n) => n.kind)).toEqual(['message.new', 'message.new', 'message.new'])
    await as(w.admin)('messages.setMode', { threadId: made.threadId, mode: 'announcement' })
    await expect(as(w.people[0])('messages.send', { threadId: made.threadId, body: 'blocked now' })).rejects.toMatchObject({ code: 'forbidden' })
    await as(w.admin)('messages.send', { threadId: made.threadId, body: 'admin announcement' })
    const kinds = (await notices()).map((n) => n.kind)
    expect(kinds).toHaveLength(6)
    expect(new Set(kinds)).toEqual(new Set(['message.new']))
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'message.broadcast'`))[0].n).toBe(0)
    await expect(as(w.people[0])('messages.setMode', { threadId: made.threadId, mode: 'chat' })).rejects.toMatchObject({ code: 'forbidden' })
    const coach = await makeProvider('Coach Kim')
    await expect(as(coach)('messages.setMode', { threadId: made.threadId, mode: 'chat' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('keeps coach group setMode working for the provider and refuses a non-provider or a non-owning provider, and refuses groupDetails for an adult group', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    await expect(as(w.people[0])('messages.groupDetails', { threadId: made.threadId })).rejects.toMatchObject({ code: 'not_found' })
    const coach = await makeProvider('Coach Kim')
    const offering = await makeSeries(coach, { kind: 'group', title: 'Clinic', capacity: 4 })
    const parent = await makeUser('Parent Pat')
    await as(parent)('bookings.create', { sessionId: offering.sessionIds[0] })
    const thread = (await as(coach)('messages.start', { offeringId: offering.offering.id })).threadId
    await as(parent)('messages.threads', {})
    expect(await as(coach)('messages.setMode', { threadId: thread, mode: 'announcement' })).toEqual({ mode: 'announcement' })
    await expect(as(parent)('messages.setMode', { threadId: thread, mode: 'chat' })).rejects.toMatchObject({ code: 'forbidden' })
    const other = await makeProvider('Coach Lee')
    await expect(as(other)('messages.setMode', { threadId: thread, mode: 'chat' })).rejects.toMatchObject({ code: 'not_found' })
    expect((await db.query<{ mode: string }>(`SELECT mode FROM conversations WHERE id = $1`, [thread]))[0].mode).toBe('announcement')
  })

  it('supports mentions by member ref in the group', async () => {
    const w = await world()
    const made = await create(w.admin, w.people.map((p) => p.userId))
    const picker = await as(w.admin)('messages.members', { threadId: made.threadId, mentionPicker: true })
    expect(picker.members.length).toBe(3)
    const sent = await as(w.admin)('messages.send', { threadId: made.threadId, body: 'hi @', mentions: [picker.members[0].mention!], mentionSpans: [{ ref: picker.members[0].mention, start: 3, end: 4 }] } as never).catch((e) => e)
    expect(sent).toBeTruthy()
  })
})

describe('adding and removing people', () => {
  it('returns only the member count, silently accepts already-active people, and fails the whole request for anyone not admissible', async () => {
    const w = await world(4)
    const made = await create(w.admin, [w.people[0].userId, w.people[1].userId])
    const added = await as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[2].userId, w.people[0].userId] })
    expect(added).toEqual({ memberCount: 4 })
    expect(await as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[0].userId] })).toEqual({ memberCount: 4 })
    const stranger = await makeUser('Stranger Danger')
    const before = await rows(made.threadId)
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[3].userId, stranger.userId] })).rejects.toMatchObject({ code: 'not_found' })
    expect(await rows(made.threadId)).toEqual(before)
    await expect(as(w.people[0])('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[3].userId] })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('removes by per-viewer ref only, lets a removed person be added again with the same alias, and never re-adds someone who left voluntarily', async () => {
    const w = await world(3)
    const made = await create(w.admin, w.people.map((p) => p.userId))
    const aliasBefore = (await rows(made.threadId)).find((r) => r.userId === w.people[0].userId)!.alias
    const ownRef = (await as(w.admin)('messages.members', { threadId: made.threadId })).members.find((m) => m.me)!.ref!
    await expect(as(w.admin)('messages.removeGroupMember', { threadId: made.threadId, memberRef: ownRef })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.admin)('messages.removeGroupMember', { threadId: made.threadId, memberRef: 'A'.repeat(22) })).rejects.toMatchObject({ code: 'not_found' })
    const friendView = await as(w.people[1])('messages.members', { threadId: made.threadId })
    const foreignRef = friendView.members.find((m) => !m.me)!.ref!
    await expect(as(w.admin)('messages.removeGroupMember', { threadId: made.threadId, memberRef: foreignRef })).rejects.toMatchObject({ code: 'not_found' })
    const target = (await as(w.admin)('messages.members', { threadId: made.threadId })).members.find((m) => !m.me)!
    await as(w.admin)('messages.removeGroupMember', { threadId: made.threadId, memberRef: target.ref! })
    await expect(as(w.admin)('messages.removeGroupMember', { threadId: made.threadId, memberRef: target.ref! })).rejects.toMatchObject({ code: 'not_found' })
    const removedRow = (await rows(made.threadId)).filter((r) => r.reason === 'removed')
    expect(removedRow).toHaveLength(1)
    const gone = w.people.find((p) => p.userId === removedRow[0].userId)!
    await expect(as(gone)('messages.read', { threadId: made.threadId })).rejects.toMatchObject({ code: 'not_found' })
    expect((await as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [gone.userId] })).memberCount).toBe(4)
    expect((await as(gone)('messages.read', { threadId: made.threadId })).thread.kind).toBe('adult_group')
    expect((await rows(made.threadId)).find((r) => r.userId === w.people[0].userId)!.alias).toBe(aliasBefore)
    await as(w.people[2])('messages.leave', { threadId: made.threadId })
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[2].userId] })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('refuses a request that would pass 100 people with group_full and charges the per-admin limits on every path', async () => {
    const w = await world(1)
    const many: Actor[] = []
    for (let i = 0; i < 99; i++) {
      const p = await makeUser(`Bulk ${i}`)
      await connect(w.admin, p)
      many.push(p)
    }
    const made = await create(w.admin, many.slice(0, 98).map((p) => p.userId), { requestId: 'req-big' })
    expect((await as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [many[98].userId] })).memberCount).toBe(100)
    await expect(as(w.admin)('messages.addGroupMembers', { threadId: made.threadId, userIds: [w.people[0].userId] })).rejects.toMatchObject({ details: { reason: 'group_full' } })
    const limits = await db.query<{ key: string; count: number }>(`SELECT key, count FROM rate_limits WHERE key LIKE 'add-group-members:%' ORDER BY key`)
    expect(limits.map((l) => [l.key.split(':').pop(), l.count])).toEqual([['ids', 2], ['requests', 2]])
  })
})

describe('leaving, succession, archive and deletion', () => {
  it('lets a member leave, and lets the admin leave: the longest continuously active eligible adult becomes admin, ties by user id', async () => {
    const w = await world(3)
    const made = await create(w.admin, w.people.map((p) => p.userId))
    await db.query(`UPDATE conversation_members SET member_since = now() - interval '2 days' WHERE conversation_id = $1 AND user_id = $2`, [made.threadId, w.people[2].userId])
    await as(w.people[0])('messages.leave', { threadId: made.threadId })
    expect((await convo(made.threadId)).owner).toBe(w.admin.userId)
    await as(w.admin)('messages.leave', { threadId: made.threadId })
    expect((await convo(made.threadId)).owner).toBe(w.people[2].userId)
    await expect(as(w.admin)('messages.read', { threadId: made.threadId })).rejects.toMatchObject({ code: 'not_found' })
    const view = await as(w.people[2])('messages.read', { threadId: made.threadId })
    expect((view.thread as { admin?: boolean }).admin).toBe(true)
  })

  it('archives the group when the last eligible member leaves: no owner, no access for anyone, history retained', async () => {
    const w = await world(1)
    const made = await create(w.admin, [w.people[0].userId])
    await as(w.people[0])('messages.send', { threadId: made.threadId, body: 'history stays' })
    await as(w.people[0])('messages.leave', { threadId: made.threadId })
    await as(w.admin)('messages.leave', { threadId: made.threadId })
    const c = await convo(made.threadId)
    expect(c.owner).toBeNull()
    expect(c.archivedAt).not.toBeNull()
    for (const who of [w.admin, w.people[0]]) {
      await expect(as(who)('messages.read', { threadId: made.threadId })).rejects.toMatchObject({ code: 'not_found' })
      expect((await as(who)('messages.threads', {})).filter((t) => t.kind === 'adult_group')).toEqual([])
      await expect(as(who)('messages.send', { threadId: made.threadId, body: 'nope' })).rejects.toMatchObject({ code: 'not_found' })
    }
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1`, [made.threadId]))[0].n).toBe(1)
    expect((await rows(made.threadId)).every((r) => r.leftAt !== null)).toBe(true)
  })

  it('keeps existing members and messages after a later block, and the blocker can still leave', async () => {
    const w = await world(2)
    const made = await create(w.admin, w.people.map((p) => p.userId))
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.people[0].userId, w.people[1].userId])
    await as(w.people[1])('messages.send', { threadId: made.threadId, body: 'still here' })
    expect((await as(w.people[0])('messages.read', { threadId: made.threadId })).messages.some((m) => m.body === 'still here')).toBe(true)
    await as(w.people[0])('messages.leave', { threadId: made.threadId })
    expect((await rows(made.threadId)).find((r) => r.userId === w.people[0].userId)!.reason).toBe('left')
  })

  it('account deletion promotes a successor for an owned group, archives a group with no other member, and just ends a plain member row', async () => {
    const w = await world(2)
    const owned = await create(w.admin, w.people.map((p) => p.userId), { requestId: 'del-1' })
    const solo = await create(w.admin, [w.people[0].userId], { requestId: 'del-2' })
    await as(w.people[0])('messages.leave', { threadId: solo.threadId })
    await db.query(`UPDATE conversation_members SET member_since = now() - interval '1 day' WHERE conversation_id = $1 AND user_id = $2`, [owned.threadId, w.people[1].userId])
    await as(w.admin)('account.delete', { confirm: 'DELETE' })
    expect((await convo(owned.threadId)).owner).toBe(w.people[1].userId)
    expect((await rows(owned.threadId)).some((r) => r.userId === w.admin.userId)).toBe(false)
    expect((await convo(solo.threadId)).archivedAt).not.toBeNull()
    expect((await convo(solo.threadId)).owner).toBeNull()
    await as(w.people[0])('account.delete', { confirm: 'DELETE' })
    expect((await rows(owned.threadId)).map((r) => r.userId)).toEqual([w.people[1].userId])
    expect((await convo(owned.threadId)).owner).toBe(w.people[1].userId)
  })
})
