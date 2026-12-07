import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db, dryRun, tx, type Db } from '@/server/db'
import { ensureActor, type Actor } from '@/server/modules/users/accounts'
import { ADULT_GROUP_STRIPE_CLASS, lockedAdultGroups, stripesOf } from '@/server/modules/messaging/adult-group-lifecycle'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, verifyMobile } from '../helpers/factories'
import { as } from '../helpers/run'

const REAL = Boolean(process.env.TEST_DATABASE_URL)
const POOL = Number(process.env.PG_POOL_MAX || 5)
const real = REAL && POOL >= 4 ? describe : describe.skip
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let counter = 0
const reset = () => {
  delete process.env.ADULT_GROUP_ADMISSION_BUDGET_MS
  delete process.env.ADULT_GROUP_DELETION_BUDGET_MS
}

beforeEach(async () => {
  reset()
  await resetDb()
})
const holders: { release(): void; done: Promise<void> }[] = []

afterEach(async () => {
  reset()
  const open = holders.splice(0)
  for (const h of open) h.release()
  await Promise.allSettled(open.map((h) => h.done))
})

async function idForStripe(want: 'any' | number, avoid: number[] = []): Promise<{ id: string; stripe: number }> {
  const rows = await db.query<{ id: string; s: number }>(
    `SELECT 'usr_lk_' || g || '_' || $1::text AS id, ((hashtext('usr_lk_' || g || '_' || $1::text) % 256) + 256) % 256 AS s FROM generate_series(1, 4000) g`, [String(++counter)])
  const hit = rows.find((r) => (want === 'any' ? !avoid.includes(Number(r.s)) : Number(r.s) === want))
  if (!hit) throw new Error('no id for stripe')
  return { id: hit.id, stripe: Number(hit.s) }
}

async function person(name: string, id?: string): Promise<Actor> {
  const n = ++counter
  let actor = await ensureActor(db, { id: id ?? newId('usr'), email: `${name.toLowerCase().replace(/\W/g, '')}${n}@lock.example.com`, name })
  actor = await verifyMobile(actor, `+1415556${String(n).padStart(4, '0')}`)
  return (await as(actor)('onboarding.complete', { displayName: name, adult: true, playsTennis: true, level: { tier: 'intermediate' } }))!.actor
}

const connect = async (a: Actor, b: Actor) => {
  const [lo, hi] = a.userId < b.userId ? [a.userId, b.userId] : [b.userId, a.userId]
  await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
}

async function group(adminName = 'Alex Admin', friends = 2) {
  const admin = await person(adminName)
  const people: Actor[] = []
  for (let i = 0; i < friends; i++) {
    const p = await person(`Friend ${i + 1}`)
    await connect(admin, p)
    people.push(p)
  }
  const made = await as(admin)('messages.newGroup', { requestId: `lk-${admin.userId}`, name: 'Lock group', userIds: people.map((p) => p.userId) })
  return { admin, people, threadId: made.threadId }
}

const holder = (run: (t: Db) => Promise<void>) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let ready!: () => void
  const readyP = new Promise<void>((resolve) => { ready = resolve })
  const done = tx(async (t) => {
    await run(t)
    ready()
    await gate
  })
  const handle = { release, ready: readyP, done }
  holders.push(handle)
  return handle
}

const holdStripe = (stripe: number, mode: 'shared' | 'exclusive' = 'exclusive') => holder(async (t) => {
  await t.query(`SELECT ${mode === 'shared' ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock'}($1::int, $2::int)`, [ADULT_GROUP_STRIPE_CLASS, stripe])
})

const holdConversation = (threadId: string) => holder(async (t) => {
  await t.query(`SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE`, [threadId])
})

const timed = async <T>(p: Promise<T>): Promise<{ ms: number; result: PromiseSettledResult<T> }> => {
  const t0 = Date.now()
  const [result] = await Promise.allSettled([p])
  return { ms: Date.now() - t0, result }
}

const violations = async () => (await db.query<{ id: string }>(
  `SELECT c.id FROM conversations c WHERE c.kind = 'adult_group' AND c.archived_at IS NULL AND NOT EXISTS (
     SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
     WHERE m.conversation_id = c.id AND m.user_id = c.owner_user_id AND m.left_at IS NULL)
   UNION ALL SELECT c.id FROM conversations c WHERE c.kind = 'adult_group' AND c.archived_at IS NOT NULL
     AND (c.owner_user_id IS NOT NULL OR EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.left_at IS NULL))
   UNION ALL SELECT m.conversation_id FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id AND c.kind = 'adult_group'
     WHERE m.left_at IS NULL AND u.deleted_at IS NOT NULL`)).map((r) => r.id)

const del = (who: Actor) => as(who)('account.delete', { confirm: 'DELETE' })

real('lifecycle stripes: deletion and admission contention', () => {
  it('lets a deletion in a different stripe finish while another deletion waits, and gives the waiting one the dedicated busy answer with nothing changed', async () => {
    process.env.ADULT_GROUP_DELETION_BUDGET_MS = '400'
    const a = await idForStripe('any')
    const b = await idForStripe('any', [a.stripe])
    const userA = await person('Delete Ann', a.id)
    const userB = await person('Delete Bob', b.id)
    const blocker = holdStripe(b.stripe)
    await blocker.ready
    const fast = await timed(del(userA))
    expect(fast.result.status).toBe('fulfilled')
    expect(fast.ms).toBeLessThan(3000)
    const slow = await timed(del(userB))
    expect(slow.result.status).toBe('rejected')
    expect((slow.result as PromiseRejectedResult).reason).toMatchObject({ code: 'unavailable', details: { reason: 'deletion_busy' } })
    expect(slow.ms).toBeLessThan(3000)
    expect((await db.query<{ deleted: boolean }>(`SELECT deleted_at IS NOT NULL AS deleted FROM users WHERE id = $1`, [userB.userId]))[0].deleted).toBe(false)
    blocker.release()
    await blocker.done
    await del(userB)
    expect((await db.query<{ deleted: boolean }>(`SELECT deleted_at IS NOT NULL AS deleted FROM users WHERE id = $1`, [userB.userId]))[0].deleted).toBe(true)
  })

  it('makes an admission naming a user in a held stripe fail with the dedicated busy answer within the total budget, writing nothing', async () => {
    process.env.ADULT_GROUP_ADMISSION_BUDGET_MS = '400'
    const admin = await person('Alex Admin')
    const free = await idForStripe('any', (await stripesOf(db, [admin.userId])))
    const held = await idForStripe('any', [...(await stripesOf(db, [admin.userId])), free.stripe])
    const friendFree = await person('Free Friend', free.id)
    const friendHeld = await person('Held Friend', held.id)
    await connect(admin, friendFree)
    await connect(admin, friendHeld)
    const before = (await db.query<{ n: number }>(`SELECT (SELECT count(*)::int FROM conversations) + (SELECT count(*)::int FROM conversation_members) + (SELECT count(*)::int FROM chat_group_requests) AS n`))[0].n
    const blocker = holdStripe(held.stripe)
    await blocker.ready
    const out = await timed(as(admin)('messages.newGroup', { requestId: 'busy-1', name: 'Busy group', userIds: [friendFree.userId, friendHeld.userId] }))
    expect(out.result.status).toBe('rejected')
    expect((out.result as PromiseRejectedResult).reason).toMatchObject({ code: 'unavailable', details: { reason: 'adult_groups_busy' } })
    expect(out.ms).toBeGreaterThanOrEqual(300)
    expect(out.ms).toBeLessThan(2500)
    expect((await db.query<{ n: number }>(`SELECT (SELECT count(*)::int FROM conversations) + (SELECT count(*)::int FROM conversation_members) + (SELECT count(*)::int FROM chat_group_requests) AS n`))[0].n).toBe(before)
    blocker.release()
    await blocker.done
    expect((await as(admin)('messages.newGroup', { requestId: 'busy-1', name: 'Busy group', userIds: [friendFree.userId, friendHeld.userId] })).created).toBe(true)
  })

  it('bounds the total wait across a multi-stripe set: several held stripes cost one budget, not one budget each', async () => {
    process.env.ADULT_GROUP_ADMISSION_BUDGET_MS = '500'
    const admin = await person('Alex Admin')
    const used = [...(await stripesOf(db, [admin.userId]))]
    const picks: { id: string; stripe: number }[] = []
    for (let i = 0; i < 3; i++) {
      const p = await idForStripe('any', used)
      used.push(p.stripe)
      picks.push(p)
    }
    const friends: Actor[] = []
    for (const p of picks) {
      const f = await person(`Stripe Friend ${p.stripe}`, p.id)
      await connect(admin, f)
      friends.push(f)
    }
    const blockers = [holdStripe(picks[1].stripe), holdStripe(picks[2].stripe)]
    await Promise.all(blockers.map((b) => b.ready))
    const out = await timed(as(admin)('messages.newGroup', { requestId: 'multi-1', name: 'Multi group', userIds: friends.map((f) => f.userId) }))
    expect(out.result.status).toBe('rejected')
    expect((out.result as PromiseRejectedResult).reason).toMatchObject({ details: { reason: 'adult_groups_busy' } })
    expect(out.ms).toBeLessThan(900)
    for (const b of blockers) b.release()
    await Promise.all(blockers.map((b) => b.done))
  })

  it('lets a member Leave, an owner Leave, remove, rename and setMode finish while a stripe is held exclusively', async () => {
    const g = await group('Alex Admin', 3)
    const blockers = [...new Set(await stripesOf(db, [g.admin.userId, ...g.people.map((p) => p.userId)]))].map((s) => holdStripe(s))
    await Promise.all(blockers.map((b) => b.ready))
    const refs = (await as(g.admin)('messages.members', { threadId: g.threadId })).members.filter((m) => !m.me).map((m) => m.ref!)
    const steps: (() => Promise<unknown>)[] = [
      () => as(g.admin)('messages.renameGroup', { threadId: g.threadId, name: 'Held rename' }),
      () => as(g.admin)('messages.setMode', { threadId: g.threadId, mode: 'announcement' }),
      () => as(g.admin)('messages.removeGroupMember', { threadId: g.threadId, memberRef: refs[0] }),
      async () => {
        const [stay] = await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND left_at IS NULL AND user_id <> $2 ORDER BY user_id LIMIT 1`, [g.threadId, g.admin.userId])
        return as(g.people.find((p) => p.userId === stay.userId)!)('messages.leave', { threadId: g.threadId })
      },
      () => as(g.admin)('messages.leave', { threadId: g.threadId }),
    ]
    for (const step of steps) {
      const out = await timed(step())
      expect(out.result.status).toBe('fulfilled')
      expect(out.ms).toBeLessThan(2000)
    }
    for (const b of blockers) b.release()
    await Promise.all(blockers.map((b) => b.done))
    expect(await violations()).toEqual([])
  })

  it('is not wait-free: a Leave waits for a held lock on the same conversation and completes only after release, while another conversation is unaffected', async () => {
    const g1 = await group('Alex Admin', 2)
    const g2 = await group('Blair Admin', 2)
    const blocker = holdConversation(g1.threadId)
    await blocker.ready
    let settled = false
    const waiting = as(g1.people[0])('messages.leave', { threadId: g1.threadId }).finally(() => { settled = true })
    const other = await timed(as(g2.people[0])('messages.leave', { threadId: g2.threadId }))
    expect(other.result.status).toBe('fulfilled')
    expect(other.ms).toBeLessThan(2000)
    await sleep(400)
    expect(settled).toBe(false)
    blocker.release()
    await blocker.done
    await waiting
    expect((await db.query<{ left: boolean }>(`SELECT left_at IS NOT NULL AS "left" FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [g1.threadId, g1.people[0].userId]))[0].left).toBe(true)
  })
})

real('lock order observed in pg_locks', () => {
  const classLocks = () => db.query<{ mode: string; granted: boolean; stripe: number }>(
    `SELECT mode, granted, objid::int AS stripe FROM pg_locks WHERE locktype = 'advisory' AND classid = $1::oid ORDER BY objid, mode`, [ADULT_GROUP_STRIPE_CLASS])

  it('holds every admission stripe, shared, before the conversation row lock is requested', async () => {
    const g = await group('Alex Admin', 1)
    const extra = await person('Third Friend')
    await connect(g.admin, extra)
    const blocker = holdConversation(g.threadId)
    await blocker.ready
    const pending = as(g.admin)('messages.addGroupMembers', { threadId: g.threadId, userIds: [extra.userId] })
    await sleep(500)
    const held = await classLocks()
    const want = await stripesOf(db, [g.admin.userId, extra.userId])
    expect(held.filter((l) => l.granted).map((l) => l.stripe).sort((a, b) => a - b)).toEqual(want)
    expect(held.every((l) => l.mode === 'ShareLock')).toBe(true)
    blocker.release()
    await blocker.done
    await pending
    expect(await classLocks()).toEqual([])
  })

  it('holds the deleter’s own stripe exclusively before it waits for the provider’s session rows', async () => {
    const coach = await makeProvider('Coach Dana')
    const series = await makeSeries(coach, { capacity: 2 })
    const blocker = holder(async (t) => {
      await t.query(`SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE`, [series.sessionIds[0]])
    })
    await blocker.ready
    const pending = del(coach)
    await sleep(500)
    const held = await classLocks()
    expect(held).toEqual([{ mode: 'ExclusiveLock', granted: true, stripe: (await stripesOf(db, [coach.userId]))[0] }])
    blocker.release()
    await blocker.done
    await pending
  })
})

real('owner and archive invariants under concurrent lifecycle changes', () => {
  it('keeps an active live owner or an archived empty group when an admin Leave races the deletion of the likely successor, in both orders', async () => {
    for (let i = 0; i < 4; i++) {
      const g = await group(`Admin ${i}`, 2)
      await db.query(`UPDATE conversation_members SET member_since = now() - interval '1 day' WHERE conversation_id = $1 AND user_id = $2`, [g.threadId, g.people[0].userId])
      const jobs = i % 2 === 0 ? [as(g.admin)('messages.leave', { threadId: g.threadId }), del(g.people[0])] : [del(g.people[0]), as(g.admin)('messages.leave', { threadId: g.threadId })]
      const settled = await Promise.allSettled(jobs)
      expect(settled.every((s) => s.status === 'fulfilled')).toBe(true)
      expect(await violations()).toEqual([])
    }
  })

  it('keeps the invariants when two members leave together, when an add races the added person’s deletion, and when a create races a member’s or the creator’s deletion', async () => {
    for (let i = 0; i < 3; i++) {
      const g = await group(`Pair ${i}`, 2)
      const both = await Promise.allSettled([as(g.admin)('messages.leave', { threadId: g.threadId }), as(g.people[0])('messages.leave', { threadId: g.threadId })])
      expect(both.every((s) => s.status === 'fulfilled')).toBe(true)
      expect(await violations()).toEqual([])
      const h = await group(`Add ${i}`, 1)
      const target = await person(`Target ${i}`)
      await connect(h.admin, target)
      const racing = await Promise.allSettled(i % 2 === 0
        ? [as(h.admin)('messages.addGroupMembers', { threadId: h.threadId, userIds: [target.userId] }), del(target)]
        : [del(target), as(h.admin)('messages.addGroupMembers', { threadId: h.threadId, userIds: [target.userId] })])
      expect(racing.filter((s) => s.status === 'rejected').every((s) => (s as PromiseRejectedResult).reason?.code === 'not_found')).toBe(true)
      expect(await violations()).toEqual([])
      const creator = await person(`Creator ${i}`)
      const friendA = await person(`Mate A ${i}`)
      const friendB = await person(`Mate B ${i}`)
      await connect(creator, friendA)
      await connect(creator, friendB)
      const creating = await Promise.allSettled([
        as(creator)('messages.newGroup', { requestId: `race-${i}`, name: 'Race', userIds: [friendA.userId, friendB.userId] }),
        del(i % 2 === 0 ? creator : friendA),
      ])
      expect(creating.filter((s) => s.status === 'rejected').every((s) => ['not_found', 'forbidden', 'unauthorized'].includes((s as PromiseRejectedResult).reason?.code))).toBe(true)
      expect(await violations()).toEqual([])
    }
  })
})

describe('account deletion before the adult-group migration', () => {
  it('runs a discovery query that references only columns that exist before migration 0072 and returns no rows', async () => {
    const user = await person('Old Schema')
    const outcome = await dryRun(async (t) => {
      await t.query(`ALTER TABLE conversations RENAME COLUMN owner_user_id TO moved_owner`)
      await t.query(`ALTER TABLE conversations RENAME COLUMN archived_at TO moved_archived`)
      await t.query(`ALTER TABLE conversations RENAME COLUMN creator_user_id TO moved_creator`)
      await t.query(`ALTER TABLE conversation_members RENAME COLUMN left_reason TO moved_reason`)
      await t.query(`ALTER TABLE conversation_members RENAME COLUMN member_since TO moved_since`)
      return lockedAdultGroups(t, user.userId)
    })
    expect(outcome).toEqual([])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'conversations' AND column_name = 'owner_user_id'`))[0].n).toBe(1)
  })
})
