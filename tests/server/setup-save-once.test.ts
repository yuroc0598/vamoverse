import { beforeEach, describe, expect, it, vi } from 'vitest'
import { completeOnboarding, setupLater } from '@/api/sdk.gen'
import { ApiError, call, connect } from '@/lib/api'
import { readSetupSave, saveSetupOnce, type SetupSave } from '@/lib/setup-draft'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser, verifyMobile } from '../helpers/factories'

type Done = { kids: { id: string }[]; next: string }

const store = new Map<string, string>()
beforeEach(async () => {
  store.clear()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  })
  await resetDb()
})

const CHILD = { displayName: 'Avery', birthYear: 2016, guardianConsent: true, interests: [] }
const LATER = { adult: true, displayName: 'Nina Park', city: null, roles: ['parent', 'player'], kids: [CHILD] }
const FINISH = {
  displayName: 'Nina Park', adult: true, city: null, playsTennis: true, booksForKids: true, offersCoaching: false, offersHitting: false,
  level: { tier: 'beginner' }, goals: ['Get fit'], kids: [CHILD],
}

async function nina(tag: string) {
  const user = await makeUser('Nina Park', { onboard: false })
  await verifyMobile(user, `+1415555${tag}`)
  await db.query(`UPDATE users SET password_hash = 'set', password_set_at = now() WHERE id = $1`, [user.userId])
  const { token } = await createSession(db, user.userId, 'web')
  const api = connect(process.env.API_URL!)
  const asks: string[] = []
  const ask = async (save: SetupSave): Promise<Done> => {
    asks.push(save.key)
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': save.key }
    return await (save.how === 'later' ? call(setupLater, { body: save.body as never }, api, headers) : call(completeOnboarding, { body: save.body as never }, api, headers)) as Done
  }
  const children = async () => (await db.query<{ name: string }>(`SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL`, [user.userId])).map((r) => r.name)
  return { id: user.userId, ask, asks, children }
}

const key = () => crypto.randomUUID()
const lost = () => { throw new ApiError('Something went wrong. Please try again.', 0, 'unavailable') }

describe.each([['later', LATER], ['finish', FINISH]] as const)('saving the setup once, against the real server: %s', (how, body) => {
  it('two taps at the same moment send one request and make one child', async () => {
    const who = await nina('0161')
    const [first, second] = await Promise.all([
      saveSetupOnce(who.id, { how, key: key(), body }, who.ask),
      saveSetupOnce(who.id, { how, key: key(), body }, who.ask),
    ])
    expect(first).toMatchObject({ kind: 'saved' })
    expect(second).toBeNull()
    expect(who.asks).toHaveLength(1)
    expect(await who.children()).toEqual(['Avery Park'])
    expect(readSetupSave(who.id)).toBeNull()
  })

  it('two requests with the same key that overlap both end well, with one child', async () => {
    const who = await nina('0162')
    const save: SetupSave = { how, key: key(), body }
    const other = async () => {
      for (;;) {
        try { return await who.ask(save) } catch (error) {
          if (!(error instanceof ApiError) || error.reason !== 'still_running') throw error
          await new Promise((resolve) => { setTimeout(resolve, 100) })
        }
      }
    }
    const [mine, theirs] = await Promise.all([saveSetupOnce(who.id, save, who.ask, () => new Promise((resolve) => { setTimeout(resolve, 100) })), other()])
    expect(mine).toMatchObject({ kind: 'saved', done: { kids: theirs.kids, next: theirs.next } })
    expect(theirs.kids).toHaveLength(1)
    expect(await who.children()).toEqual(['Avery Park'])
  })

  it('a lost answer keeps the request through a reload, and sending it again gives the first answer', async () => {
    const who = await nina('0163')
    const save: SetupSave = { how, key: key(), body }
    const first = await saveSetupOnce(who.id, save, async (what) => { await who.ask(what); return lost() })
    expect(first).toMatchObject({ kind: 'unsure' })
    expect(await who.children()).toEqual(['Avery Park'])

    const kept = readSetupSave(who.id)
    expect(kept).toEqual(JSON.parse(JSON.stringify(save)))
    const again = await saveSetupOnce(who.id, kept!, who.ask)
    expect(again).toMatchObject({ kind: 'saved' })
    expect((again as { done: Done }).done.kids).toHaveLength(1)
    expect(await who.children()).toEqual(['Avery Park'])
    expect(new Set(who.asks).size).toBe(1)
    expect(readSetupSave(who.id)).toBeNull()
  })

  it('a request that never arrived is sent again the same way, and makes one child', async () => {
    const who = await nina('0164')
    const save: SetupSave = { how, key: key(), body }
    expect(await saveSetupOnce(who.id, save, async () => lost())).toMatchObject({ kind: 'unsure' })
    expect(await who.children()).toEqual([])
    expect(await saveSetupOnce(who.id, readSetupSave(who.id)!, who.ask)).toMatchObject({ kind: 'saved' })
    expect(await who.children()).toEqual(['Avery Park'])
  })

  it('a refusal is final: nothing is kept, and the corrected answers go out as a new request', async () => {
    const who = await nina('0165')
    const wrong = { ...body, kids: [{ ...CHILD, guardianConsent: false }] }
    const refused = await saveSetupOnce(who.id, { how, key: key(), body: wrong }, who.ask)
    expect(refused).toMatchObject({ kind: 'refused', error: { reason: 'guardian_consent_required' } })
    expect(readSetupSave(who.id)).toBeNull()
    expect(await who.children()).toEqual([])
    expect(await saveSetupOnce(who.id, { how, key: key(), body }, who.ask)).toMatchObject({ kind: 'saved' })
    expect(await who.children()).toEqual(['Avery Park'])
  })
})

describe('what counts as an answer', () => {
  it('waits while the server is still working, and stays unsure instead of guessing', async () => {
    const waits: number[] = []
    const working = () => { throw new ApiError('Working', 409, 'conflict', { reason: 'still_running' }) }
    const outcome = await saveSetupOnce('usr_a', { how: 'later', key: key(), body: LATER }, async () => working(), async (ms) => { waits.push(ms) })
    expect(outcome).toMatchObject({ kind: 'unsure' })
    expect(waits).toHaveLength(14)
    for (const [status, reason] of [[500, undefined], [502, undefined], [0, undefined], [408, undefined], [409, 'outcome_unknown'], [409, 'key_reused']] as const) {
      const said = await saveSetupOnce('usr_a', { how: 'later', key: key(), body: LATER }, async () => { throw new ApiError('x', status, 'x', { reason }) })
      expect(said).toMatchObject({ kind: 'unsure' })
      expect(readSetupSave('usr_a')).not.toBeNull()
    }
    expect(readSetupSave('usr_b')).toBeNull()
  })
})
