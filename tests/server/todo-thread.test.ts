import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import { boundedTx, changedByThisRun, withDeadline } from '@/server/modules/calendar/todo-completion'
import { CLAIMS_COPY } from '@/lib/format'
import { readFileSync } from 'node:fs'

beforeEach(resetDb)

type Action = { key: string; label: string; style: string; command: string | null; input: Record<string, unknown> | null; path: string | null; confirm: unknown }
type Item = { id: string; kind: string; title: string; context: string; detail: string; at: string; state: string; outcome: string | null; completedAt: string | null; pending: string | null; manual: boolean; path: string; actions: Action[] }
type Thread = { count: number; pinned: { title: string; count: number; preview: string; at: string | null }; open: Item[]; done: Item[]; history: { days: number; limit: number } }
const thread = async (who: Actor) => (await as(who)('todo.thread', {})) as unknown as Thread
const itemOf = async (who: Actor, itemId: string) => (await as(who)('todo.item', { itemId })) as unknown as Item
const run = (who: Actor, action: Action) => (as(who) as unknown as (name: string, input: unknown) => Promise<unknown>)(action.command!, action.input ?? {})
const me = async (who: Actor) => (await as(who)('account.me', {}))! as unknown as { iconCount: number; tabs: { key: string; badge: number | null }[]; chatBadge: { unread: number; todo: number; total: number } }
const doneRows = (who: Actor) => db.query<{ itemId: string; outcome: string; command: string }>(`SELECT item_id AS "itemId", outcome, command FROM todo_done WHERE user_id = $1 ORDER BY item_id`, [who.userId])

async function venmoCoach() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  return coach
}

async function world() {
  const coach = await venmoCoach()
  const maya = await makeUser('Maya Chen')
  const { sessionIds: [intro] } = await makeSeries(coach, { startTime: '07:00' })
  await as(maya)('bookings.create', { sessionId: intro })
  const priv = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], repeatWeekdays: null, startDate: daysFromToday(3), startTime: '10:00' })
  await as(coach)('bookings.addPlayer', { sessionId: priv.sessionIds[0], playerId: maya.playerId })
  const paid = await makeSeries(coach, { title: 'Cardio', capacity: 4, priceCents: 2500, methods: ['cash', 'venmo'], repeatWeekdays: null, startDate: daysFromToday(6), startTime: '16:00' })
  await as(maya)('bookings.create', { sessionId: paid.sessionIds[0], method: 'venmo' })
  return { coach, maya, priv }
}

describe('the To do thread read model', () => {
  it('is exactly the todo.list items, oldest first, each with title, context, detail and at most two buttons in todo.list’s shape, and no avatar, type or subtitle fields', async () => {
    const w = await world()
    const list = await as(w.maya)('todo.list', {})
    const t = await thread(w.maya)
    expect(t.open.map((i) => i.id).sort()).toEqual(list.cards.map((c) => c.id).sort())
    expect(t.count).toBe(list.badge)
    expect(t.done).toEqual([])
    expect(t.history).toEqual({ days: 30, limit: 50 })
    expect(t.open.map((i) => i.at)).toEqual([...t.open.map((i) => i.at)].sort())
    for (const item of t.open) {
      expect(Object.keys(item).sort()).toEqual(['actions', 'at', 'completedAt', 'context', 'detail', 'id', 'kind', 'manual', 'outcome', 'path', 'pending', 'state', 'title'])
      expect(item.state).toBe('open')
      expect(item.manual).toBe(false)
      expect(item.title.length).toBeGreaterThan(0)
      expect(item.context.length).toBeGreaterThan(0)
      expect(item.detail.length).toBeGreaterThan(0)
      expect(Number.isNaN(Date.parse(item.at))).toBe(false)
      expect(item.actions.length).toBeLessThanOrEqual(2)
      const card = list.cards.find((c) => c.id === item.id)!
      for (const action of item.actions) expect(card.actions).toContainEqual(action)
      expect(item.actions[0]).toEqual(card.actions.find((a) => a.style === 'primary') ?? card.actions[0])
    }
    const invite = t.open.find((i) => i.kind === 'invite')!
    expect(invite.title).toBe('Alex invited you to Private lesson')
    expect(JSON.stringify(list)).not.toContain('"r6"')
  })

  it('has a pinned row whose count is the open count and whose preview is the newest item’s title, and an empty one says No tasks yet', async () => {
    const w = await world()
    const t = await thread(w.maya)
    const newest = [...t.open].sort((a, b) => a.at.localeCompare(b.at)).at(-1)!
    expect(t.pinned).toEqual({ title: 'To do', count: t.count, preview: newest.title, at: newest.at })
    const stranger = await makeUser('Sam Okafor')
    expect(await thread(stranger)).toMatchObject({ count: 0, open: [], done: [], pinned: { title: 'To do', count: 0, preview: 'No tasks yet', at: null } })
  })

  it('is account scoped and setup gated: another person’s item is not found, and an unfinished account is refused like todo.list', async () => {
    const w = await world()
    const t = await thread(w.maya)
    const stranger = await makeUser('Sam Okafor')
    await expect(as(stranger)('todo.item', { itemId: t.open[0].id })).rejects.toMatchObject({ code: 'not_found' })
    expect(await itemOf(w.maya, t.open[0].id)).toEqual(t.open[0])
    const newbie = await makeUser('Nico Newbie', { onboard: false })
    await expect(as(newbie)('todo.thread', {})).rejects.toMatchObject({ details: { reason: 'setup_required' } })
    await expect(as(newbie)('todo.item', { itemId: 'invite:x' })).rejects.toMatchObject({ details: { reason: 'setup_required' } })
  })
})

describe('Done history records only what the person actually completed', () => {
  it('moves an invite to Done with the real outcome when the person declines it through its own button, and todo.item then returns the done item', async () => {
    const w = await world()
    const before = await thread(w.maya)
    const invite = before.open.find((i) => i.kind === 'invite')!
    const decline = invite.actions.find((a) => a.key === 'decline')!
    await run(w.maya, decline)
    const after = await thread(w.maya)
    expect(after.open.map((i) => i.id)).not.toContain(invite.id)
    expect(after.count).toBe(before.count - 1)
    expect(after.done).toHaveLength(1)
    expect(after.done[0]).toMatchObject({ id: invite.id, kind: 'invite', title: invite.title, context: invite.context, state: 'done', outcome: 'Declined the invite from Alex', actions: [], pending: null, manual: false })
    expect(after.done[0].completedAt).not.toBeNull()
    expect(after.pinned.count).toBe(after.count)
    expect(await itemOf(w.maya, invite.id)).toEqual(after.done[0])
    expect(await doneRows(w.maya)).toEqual([{ itemId: invite.id, outcome: 'Declined the invite from Alex', command: 'bookings.declineInvite' }])
  })

  it('records an accepted invite through its page command, and a coach’s approved join request through its own button', async () => {
    const w = await world()
    const invite = (await thread(w.maya)).open.find((i) => i.kind === 'invite')!
    await as(w.maya)('bookings.acceptInvite', { bookingId: invite.id.replace('invite:', ''), allInSeries: false, method: 'cash' } as never)
    expect((await thread(w.maya)).done.map((i) => [i.id, i.outcome])).toEqual([[invite.id, 'Accepted the lesson with Alex']])
    const coach = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await connectPayouts(coach)
    await verifySafety(coach)
    const hit = await makeSeries(coach, { kind: 'hitting', title: 'Winter hitting', capacity: 1, priceCents: 0, methods: [], levelSystem: 'utr', levelMin: 5, levelMax: 8, startDate: daysFromToday(9), startTime: '09:00', allowOverlap: true })
    const kai = await makeUser('Kai Ito')
    await as(kai)('bookings.create', { sessionId: hit.sessionIds[0] } as never)
    const request = (await thread(coach)).open.find((i) => i.kind === 'join_request')!
    expect(request.title).toBe('Kai Ito asked to join Winter hitting')
    expect(request.actions.map((a) => a.key)).toEqual(['approve', 'decline'])
    await run(coach, request.actions[0])
    const done = (await thread(coach)).done
    expect(done.map((i) => [i.id, i.outcome])).toEqual([[request.id, 'Let Kai in']])
    expect((await thread(coach)).open.map((i) => i.id)).not.toContain(request.id)
  })

  it('does not invent a Done entry when an item simply disappears, when an action fails, or for an action that is not completion', async () => {
    const w = await world()
    const t = await thread(w.maya)
    const invite = t.open.find((i) => i.kind === 'invite')!
    const stranger = await makeUser('Sam Okafor')
    await expect(as(stranger)('bookings.declineInvite', { bookingId: invite.id.replace('invite:', '') })).rejects.toBeTruthy()
    expect(await doneRows(w.maya)).toEqual([])
    expect(await doneRows(stranger)).toEqual([])
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [invite.id.replace('invite:', '')])
    const gone = await thread(w.maya)
    expect(gone.open.map((i) => i.id)).not.toContain(invite.id)
    expect(gone.done).toEqual([])
    expect(await doneRows(w.maya)).toEqual([])
    await as(w.maya)('bookings.create', { sessionId: (await db.query<{ id: string }>(`SELECT id FROM sessions ORDER BY starts_at LIMIT 1`))[0].id }).catch(() => undefined)
    expect(await doneRows(w.maya)).toEqual([])
  })

  it('keeps Done to 30 days and 50 items, never lists an item that is open again, and deletes with the account', async () => {
    const w = await world()
    const t = await thread(w.maya)
    const insert = (id: string, days: number) => db.query(
      `INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command, completed_at) VALUES ($1, $2, 'invite', 'T', 'C', 'D', '/b/x', now(), 'Declined', 'bookings.declineInvite', now() - make_interval(days => $3::int))`, [w.maya.userId, id, days])
    await insert('invite:old', 31)
    for (let i = 0; i < 52; i++) await insert(`invite:recent${i}`, 1)
    await insert(t.open[0].id, 0)
    const after = await thread(w.maya)
    expect(after.done.length).toBe(50)
    expect(after.done.map((i) => i.id)).not.toContain('invite:old')
    expect(after.done.map((i) => i.id)).not.toContain(t.open[0].id)
    expect(after.done.every((i) => i.state === 'done')).toBe(true)
    await db.query(`UPDATE bookings SET status = 'cancelled', payment_status = 'waived' WHERE booked_by_user_id = $1 AND status IN ('confirmed', 'invited')`, [w.maya.userId])
    await as(w.maya)('account.delete', { confirm: 'DELETE' })
    expect(await doneRows(w.maya)).toEqual([])
  })
})

describe('the Chat badge is the one count: unread plus open To do, Calendar shows none', () => {
  it('puts unread plus open on the Chat tab and the icon count once, keeps conversation unread untouched, and tracks completion', async () => {
    const w = await world()
    const thread0 = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    await as(w.coach)('messages.send', { threadId: thread0, body: 'See you Saturday' })
    const first = await me(w.maya)
    const t = await thread(w.maya)
    expect(first.tabs.find((x) => x.key === 'calendar')!.badge).toBeNull()
    expect(first.chatBadge).toEqual({ unread: 1, todo: t.count, total: 1 + t.count })
    expect(first.tabs.find((x) => x.key === 'chat')!.badge).toBe(first.chatBadge.total)
    expect(first.iconCount).toBe(first.chatBadge.total)
    expect(t.pinned.count).toBe(first.chatBadge.todo)
    const unreadOf = async () => (await as(w.maya)('messages.threads', {})).find((x) => x.id === thread0)!.unread
    expect(await unreadOf()).toBe(1)
    const invite = t.open.find((i) => i.kind === 'invite')!
    await run(w.maya, invite.actions.find((a) => a.key === 'decline')!)
    const second = await me(w.maya)
    expect(second.chatBadge).toEqual({ unread: 1, todo: t.count - 1, total: t.count })
    expect(second.iconCount).toBe(second.chatBadge.total)
    expect(await unreadOf()).toBe(1)
    await as(w.maya)('messages.read', { threadId: thread0 })
    const third = await me(w.maya)
    expect(third.chatBadge).toEqual({ unread: 0, todo: t.count - 1, total: t.count - 1 })
    expect(third.tabs.find((x) => x.key === 'chat')!.badge).toBe(t.count - 1)
  })

  it('shows null on the Chat tab when there is nothing, and leaves todo.list unchanged for old clients', async () => {
    const stranger = await makeUser('Sam Okafor')
    const m = await me(stranger)
    expect(m.tabs.map((x) => x.badge)).toEqual([null, null, null, null])
    expect(m.chatBadge).toEqual({ unread: 0, todo: 0, total: 0 })
    expect(m.iconCount).toBe(0)
    expect(await as(stranger)('todo.list', {})).toEqual({ badge: 0, cards: [] })
  })
})

describe('payment claims in the To do thread', () => {
  async function claimWorld() {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
    const dave = await makeUser('Dave Kim')
    const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const lesson = await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'zelle', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null })
    const sessionId = lesson.sessionIds[0]
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [kid], method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    await startSession(sessionId)
    return { coach, dave, bookingId: booked.booking.id as string }
  }

  it('shows the claim with Got it and Remind, marks it pending after Remind without completing it, then records Confirmed with the amount when the coach says Got it', async () => {
    const w = await claimWorld()
    const first = (await thread(w.coach)).open.find((i) => i.kind === 'claim')!
    expect(first.title).toBe('Check Dave’s $90 Venmo')
    expect(first.actions.map((a) => a.key)).toEqual(['yes', 'remind'])
    expect(first.pending).toBeNull()
    await run(w.coach, first.actions[1])
    const reminded = (await thread(w.coach)).open.find((i) => i.id === first.id)!
    expect(reminded.pending).toBe('Reminder sent to Dave · still waiting')
    expect(reminded.actions.map((a) => a.key)).toEqual(['yes'])
    expect((await thread(w.coach)).done).toEqual([])
    expect(await doneRows(w.coach)).toEqual([])
    await run(w.coach, reminded.actions[0])
    const after = await thread(w.coach)
    expect(after.open.map((i) => i.id)).not.toContain(first.id)
    expect(after.done.map((i) => [i.id, i.outcome])).toEqual([[first.id, 'Confirmed $90 from Dave']])
    expect(after.pinned.preview).toBe('Done · Confirmed $90 from Dave')
  })
})

describe('Done is stamped only for a genuine completion', () => {
  it('does not stamp a replayed Got it or an Everyone came that marked nobody', () => {
    expect(changedByThisRun('money.claimAnswer', { message: CLAIMS_COPY.alreadyAnswered })).toBe(false)
    expect(changedByThisRun('money.claimAnswer', { message: 'Recorded.' })).toBe(true)
    expect(changedByThisRun('attendance.everyoneCame', { marked: 0, message: 'Already marked.' })).toBe(false)
    expect(changedByThisRun('attendance.everyoneCame', { marked: 3 })).toBe(true)
  })

  it('never stamps a per-person attendance save, because its no-op cannot be told from a change outside the command’s lock', async () => {
    const w = await claimWorldForAttendance()
    const card = (await thread(w.coach)).open.find((i) => i.kind === 'attendance')!
    const bookingId = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1`, [card.id.replace('attendance:', '')]))[0].id
    await as(w.coach)('bookings.attendance', { bookingId, outcome: 'attended' } as never)
    await as(w.coach)('bookings.attendance', { bookingId, outcome: 'attended' } as never)
    expect(await doneRows(w.coach)).toEqual([])
  })

  it('records Everyone came through the card’s own button, and a second press records nothing new', async () => {
    const w = await claimWorldForAttendance()
    const card = (await thread(w.coach)).open.find((i) => i.kind === 'attendance')!
    await run(w.coach, card.actions.find((a) => a.key === 'all')!)
    const rows = await doneRows(w.coach)
    expect(rows).toEqual([{ itemId: card.id, outcome: 'Saved attendance · everyone came', command: 'attendance.everyoneCame' }])
    const stamp = (await db.query<{ at: Date }>(`SELECT completed_at AS at FROM todo_done WHERE user_id = $1`, [w.coach.userId]))[0].at
    await as(w.coach)('attendance.everyoneCame', { sessionId: card.id.replace('attendance:', '') })
    expect(new Date((await db.query<{ at: Date }>(`SELECT completed_at AS at FROM todo_done WHERE user_id = $1`, [w.coach.userId]))[0].at).getTime()).toBe(new Date(stamp).getTime())
  })

  it('bounds the whole watch and record path: the database enforces statement and lock timeouts, a late job returns nothing, and a late job never starts a write', async () => {
    expect(await withDeadline(Promise.resolve(7), 50)).toBe(7)
    expect(await withDeadline(new Promise((resolve) => setTimeout(() => resolve(1), 400)), 30)).toBeNull()
    expect(await withDeadline(Promise.reject(new Error('down')), 50)).toBeNull()
    const seen = await boundedTx(1000, async (t) => ({
      statement: (await t.query<{ statement_timeout: string }>(`SHOW statement_timeout`))[0].statement_timeout,
      lock: (await t.query<{ lock_timeout: string }>(`SHOW lock_timeout`))[0].lock_timeout,
    }))
    expect(seen).toEqual({ statement: '750ms', lock: '250ms' })
    const late = await boundedTx(30, async (t, live) => {
      await new Promise((resolve) => setTimeout(resolve, 150))
      if (live()) await t.query(`INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command) SELECT id, 'invite:late', 'invite', 'T', 'C', 'D', '/b/x', now(), 'x', 'x' FROM users LIMIT 1`)
      return 'finished'
    })
    expect(late).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await db.query(`SELECT 1 FROM todo_done WHERE item_id = 'invite:late'`)).toEqual([])
  })

  it('prunes expired history of any account, including one whose owner was deleted by older code', async () => {
    const w = await world()
    const gone = await makeUser('Gone Person')
    const insert = (userId: string, id: string, days: number) => db.query(
      `INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command, completed_at) VALUES ($1, $2, 'invite', 'T', 'C', 'D', '/b/x', now(), 'Declined', 'bookings.declineInvite', now() - make_interval(days => $3::int))`, [userId, id, days])
    await insert(gone.userId, 'invite:stale', 40)
    await insert(gone.userId, 'invite:fresh', 2)
    const invite = (await thread(w.maya)).open.find((i) => i.kind === 'invite')!
    await run(w.maya, invite.actions.find((a) => a.key === 'decline')!)
    expect((await db.query<{ id: string }>(`SELECT item_id AS id FROM todo_done WHERE user_id = $1`, [gone.userId])).map((r) => r.id)).toEqual(['invite:fresh'])
  })
})

describe('account deletion on both sides of migration 0073', () => {
  it('removes the person’s Done history, and still deletes an account on a database that does not have the table yet', async () => {
    const withRows = await makeUser('Ola Rows')
    await db.query(`INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command) VALUES ($1, 'invite:x', 'invite', 'T', 'C', 'D', '/b/x', now(), 'Declined', 'bookings.declineInvite')`, [withRows.userId])
    await as(withRows)('account.delete', { confirm: 'DELETE' })
    expect(await db.query(`SELECT 1 FROM todo_done WHERE user_id = $1`, [withRows.userId])).toEqual([])
    const older = await makeUser('Ola Older')
    await db.query(`DROP TABLE todo_done`)
    try {
      await as(older)('account.delete', { confirm: 'DELETE' })
      expect((await db.query<{ gone: boolean }>(`SELECT deleted_at IS NOT NULL AS gone FROM users WHERE id = $1`, [older.userId]))[0].gone).toBe(true)
    } finally {
      await db.query(readFileSync('db/migrations/0073_todo_done.sql', 'utf8'))
    }
  })
})

async function claimWorldForAttendance() {
  const coach = await venmoCoach()
  const lesson = await makeSeries(coach, { title: 'Junior lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startDate: daysFromToday(2), startTime: '09:00', repeatWeekdays: null })
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  await as(dave)('bookings.create', { sessionId: lesson.sessionIds[0], playerIds: [kid], method: 'cash' })
  await startSession(lesson.sessionIds[0])
  return { coach }
}
