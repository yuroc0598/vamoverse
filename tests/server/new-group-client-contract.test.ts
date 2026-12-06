import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandError } from '@/lib/client/api'
import type { AdultGroupApi } from '@/lib/adult-group-api'
import { createNewGroupSession, type NewGroupSession } from '@/lib/new-group-session'
import { AppError } from '@/server/errors'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => { delete process.env.ADULT_GROUPS_ENABLED })

const connect = async (a: Actor, b: Actor) => {
  const [lo, hi] = a.userId < b.userId ? [a.userId, b.userId] : [b.userId, a.userId]
  await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING`, [lo, hi])
}

type Reason = { reason?: string }
const wire = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    if (error instanceof AppError) throw new CommandError(error.message, error.code, error.status, error.details as Reason | undefined)
    throw error
  }
}

function serverApi(actor: Actor, lose: { create: boolean } = { create: false }): Pick<AdultGroupApi, 'people' | 'create'> {
  const run = as(actor)
  return {
    people: () => wire(() => run('messages.newGroupPeople', {})),
    create: async (input) => {
      const result = await wire(() => run('messages.newGroup', input))
      if (lose.create) { lose.create = false; throw new TypeError('network') }
      return result
    },
  }
}

const until = (session: NewGroupSession, done: () => boolean) => new Promise<void>((resolve, reject) => {
  if (done()) return resolve()
  const timer = setTimeout(() => { off(); reject(new Error('timed out waiting for the draft to settle')) }, 15000)
  const off = session.subscribe(() => { if (done()) { clearTimeout(timer); off(); resolve() } })
})
const loaded = (session: NewGroupSession) => until(session, () => session.getState().people.status !== 'loading')
const groups = async () => (await db.query<{ id: string; owner: string; creator: string; title: string }>(
  `SELECT id, owner_user_id AS owner, creator_user_id AS creator, title FROM conversations WHERE kind = 'adult_group' ORDER BY id`))

async function world() {
  process.env.ADULT_GROUPS_ENABLED = '1'
  const me = await makeUser('Alex Rivera')
  const friends = [await makeUser('Friend One'), await makeUser('Friend Two'), await makeUser('Friend Three')]
  for (const f of friends) await connect(me, f)
  const stranger = await makeUser('Stranger')
  return { me, friends, stranger }
}

function drive(api: Pick<AdultGroupApi, 'people' | 'create'>) {
  let n = 0
  const open = vi.fn()
  const leave = vi.fn()
  const session: NewGroupSession = createNewGroupSession({ api, mintId: () => `draft-key-${++n}-${'x'.repeat(16)}`, open, leave })
  const settled = () => vi.waitFor(() => {
    if (session.getState().phase === 'sending' && open.mock.calls.length === 0) throw new Error('still sending')
  }, { timeout: 15000, interval: 20 })
  return { session, open, leave, settled }
}

describe('the creation client against the real group commands', () => {
  it('lists only the caller’s eligible connections and creates one group with the caller as admin and owner', async () => {
    const { me, friends, stranger } = await world()
    const { session, open, settled } = drive(serverApi(me))
    session.start()
    await loaded(session)
    const state = session.getState()
    if (state.people.status !== 'ready') throw new Error('people not ready')
    expect(state.people.people.map((p) => p.userId).sort()).toEqual(friends.map((f) => f.userId).sort())
    expect(state.people.people.some((p) => p.userId === stranger.userId || p.userId === me.userId)).toBe(false)
    session.toggle(friends[0].userId)
    session.toggle(friends[1].userId)
    session.next()
    session.setName('  Saturday crew ')
    session.create()
    await settled()
    const [group] = await groups()
    expect(await groups()).toHaveLength(1)
    expect(group).toMatchObject({ owner: me.userId, creator: me.userId, title: 'Saturday crew' })
    expect(open).toHaveBeenCalledExactlyOnceWith(group.id)
  })

  it('treats a lost response as unconfirmed and creates exactly one group when the identical request is retried', async () => {
    const { me, friends } = await world()
    const { session, open, settled } = drive(serverApi(me, { create: true }))
    session.start()
    await loaded(session)
    session.toggle(friends[0].userId)
    session.next()
    session.setName('Lost reply')
    session.create()
    await settled()
    expect(session.getState()).toMatchObject({ phase: 'uncertain', locked: true, retryable: true })
    expect(await groups()).toHaveLength(1)
    session.setName('Edited')
    expect(session.getState().name).toBe('Lost reply')
    session.retry()
    await settled()
    const all = await groups()
    expect(all).toHaveLength(1)
    expect(open).toHaveBeenCalledExactlyOnceWith(all[0].id)
  })

  it('refreshes eligibility when a picked connection is blocked before Create, creating nothing and requiring review', async () => {
    const { me, friends } = await world()
    const { session, open, settled } = drive(serverApi(me))
    session.start()
    await loaded(session)
    session.toggle(friends[0].userId)
    session.toggle(friends[1].userId)
    session.next()
    session.setName('Weekend')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [friends[1].userId, me.userId])
    session.create()
    await settled()
    expect(await groups()).toHaveLength(0)
    expect(open).not.toHaveBeenCalled()
    const state = session.getState()
    expect(state).toMatchObject({ step: 'pick', phase: 'editing', notice: 'selection_gone', selected: [friends[0].userId], name: 'Weekend' })
    if (state.people.status !== 'ready') throw new Error('people not refreshed')
    expect(state.people.people.map((p) => p.userId)).not.toContain(friends[1].userId)
    session.next()
    session.create()
    await settled()
    expect(await groups()).toHaveLength(1)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('shows the switch-off refusals as definite and creates nothing', async () => {
    const { me, friends } = await world()
    const api = serverApi(me)
    const { session, settled } = drive(api)
    session.start()
    await loaded(session)
    session.toggle(friends[0].userId)
    session.next()
    session.setName('Closed')
    process.env.ADULT_GROUPS_ENABLED = '0'
    session.create()
    await settled()
    expect(session.getState()).toMatchObject({ phase: 'unavailable', locked: false, retryable: false, name: 'Closed' })
    expect(await groups()).toHaveLength(0)
    const off = drive(api)
    off.session.start()
    await loaded(off.session)
    expect(off.session.getState().people).toEqual({ status: 'failed', unavailable: true })
  })

  it('hides Retry when the request key is closed and never mints a new key from it', async () => {
    const { me, friends } = await world()
    const { session, settled } = drive(serverApi(me, { create: true }))
    session.start()
    await loaded(session)
    session.toggle(friends[0].userId)
    session.next()
    session.setName('Closed key')
    session.create()
    await settled()
    const [made] = await groups()
    await as(me)('messages.leave', { threadId: made.id })
    session.retry()
    await settled()
    expect(session.getState()).toMatchObject({ phase: 'uncertain', locked: true, retryable: false })
    expect(await groups()).toHaveLength(1)
  })
})
