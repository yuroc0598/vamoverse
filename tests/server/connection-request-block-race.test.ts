import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const hooks = vi.hoisted(() => ({
  beforeTx: null as null | (() => Promise<void>),
  wrap: null as null | ((t: Db) => Db),
}))

vi.mock('@/server/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/server/db')>()
  return {
    ...original,
    tx: async <T,>(fn: (t: Db) => Promise<T>): Promise<T> => {
      const before = hooks.beforeTx
      hooks.beforeTx = null
      if (before) await before()
      return original.tx((t) => fn(hooks.wrap ? hooks.wrap(t) : t))
    },
  }
})

const { db } = await import('@/server/db')

beforeEach(async () => {
  hooks.beforeTx = null
  hooks.wrap = null
  await resetDb()
})
afterEach(() => { hooks.beforeTx = null; hooks.wrap = null })

const LOCK = /pg_advisory_xact_lock\(hashtext\(\$1\), hashtext\(\$2\)\)/

function logged(log: string[], afterLock?: (t: Db) => Promise<unknown>): (t: Db) => Db {
  return (t) => {
    let fired = false
    return {
      query: (async (text: string, params?: unknown[]) => {
        log.push(text)
        const rows = await t.query(text, params as never)
        if (!fired && afterLock && LOCK.test(text)) {
          fired = true
          await afterLock(t)
        }
        return rows
      }) as Db['query'],
    }
  }
}

const requests = () => db.query(`SELECT from_user_id AS sender, to_user_id AS recipient, status FROM connection_requests`)
const notices = () => db.query(`SELECT kind FROM notifications WHERE kind = 'connection.request'`)
const nothingWritten = async () => {
  expect(await requests()).toEqual([])
  expect(await notices()).toEqual([])
}

async function qrPair() {
  const owner = await makeUser('Adult Sharer')
  const scanner = await makeUser('Adult Scanner')
  const shared = await as(owner)('qr.mine', {})
  if (!shared.eligible) throw new Error('Expected an eligible share')
  return { owner, scanner, code: shared.code }
}

const userBlock = (t: Db, blocker: string, blocked: string) => t.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [blocker, blocked])

describe('QR connect takes the pair lock before it rechecks blocks and inserts', () => {
  it('locks the pair first: before the user rows, the block recheck, the capacity check and the insert', async () => {
    const { scanner, code } = await qrPair()
    const log: string[] = []
    hooks.wrap = logged(log)
    expect(await as(scanner)('qr.connect', { code })).toEqual({ state: 'sent' })
    const at = (re: RegExp) => log.findIndex((q) => re.test(q))
    const lock = at(LOCK)
    expect(lock).toBe(0)
    expect(at(/FROM users WHERE id IN \(\$1, \$2\) ORDER BY id FOR NO KEY UPDATE/)).toBeGreaterThan(lock)
    expect(at(/FROM user_blocks/)).toBeGreaterThan(at(/FOR NO KEY UPDATE/))
    expect(at(/INSERT INTO connection_requests/)).toBeGreaterThan(at(/FROM user_blocks/))
    expect(log.filter((q) => LOCK.test(q))).toHaveLength(1)
    expect(await requests()).toHaveLength(1)
  })

  it.each(['scanner', 'owner'] as const)('a user block committed by the %s while this request waited for the pair lock is seen: neutral refusal, nothing written', async (side) => {
    const { owner, scanner, code } = await qrPair()
    hooks.wrap = logged([], (t) => (side === 'scanner' ? userBlock(t, scanner.userId, owner.userId) : userBlock(t, owner.userId, scanner.userId)))
    expect(await as(scanner)('qr.connect', { code })).toEqual({ available: false })
    await nothingWritten()
  })

  it('a provider block committed while waiting is seen too', async () => {
    const provider = await makeProvider('Alex Rivera')
    const owner = await makeUser('Adult Sharer')
    const shared = await as(owner)('qr.mine', {})
    if (!shared.eligible) throw new Error('Expected an eligible share')
    hooks.wrap = logged([], (t) => t.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [provider.providerId, owner.userId]))
    expect(await as(provider)('qr.connect', { code: shared.code })).toEqual({ available: false })
    await nothingWritten()
  })

  it('with no block, repeated connects still dedupe to one request and one notification', async () => {
    const { scanner, code } = await qrPair()
    expect(await as(scanner)('qr.connect', { code })).toEqual({ state: 'sent' })
    expect(await as(scanner)('qr.connect', { code })).toEqual({ state: 'sent' })
    expect(await requests()).toHaveLength(1)
    expect(await notices()).toHaveLength(1)
  })

  it('a refusal for a block uses the same body as a bad code, with no rate-limit use', async () => {
    const { owner, scanner, code } = await qrPair()
    await userBlock(db, owner.userId, scanner.userId)
    const blocked = await as(scanner)('qr.connect', { code })
    expect(blocked).toEqual(await as(scanner)('qr.connect', { code: 'nope' }))
    expect(await db.query(`SELECT 1 FROM rate_limits WHERE key LIKE 'connections.request:%'`)).toEqual([])
  })
})

describe('an ordinary connection request takes the same pair lock before its final recheck and insert', () => {
  async function pair() {
    const sender = await makeUser('Maya Chen')
    const target = await makeUser('Dana Cole')
    return { sender, target }
  }

  it('locks the pair, then rechecks visibility and blocks, then inserts', async () => {
    const { sender, target } = await pair()
    const log: string[] = []
    hooks.wrap = logged(log)
    expect(await as(sender)('connections.request', { userId: target.userId })).toMatchObject({ state: 'sent' })
    const lock = log.findIndex((q) => LOCK.test(q))
    expect(lock).toBe(0)
    expect(log.findIndex((q) => /FROM user_blocks ub/.test(q))).toBeGreaterThan(lock)
    expect(log.findIndex((q) => /INSERT INTO connection_requests/.test(q))).toBeGreaterThan(log.findIndex((q) => /FROM user_blocks ub/.test(q)))
    expect(await requests()).toHaveLength(1)
    expect(await notices()).toHaveLength(1)
  })

  it.each(['sender', 'target'] as const)('a block committed by the %s after the first visibility check and before the insert is honored: the same not-found answer as a hidden person, nothing written', async (side) => {
    const { sender, target } = await pair()
    hooks.beforeTx = async () => { await (side === 'sender' ? userBlock(db, sender.userId, target.userId) : userBlock(db, target.userId, sender.userId)) }
    await expect(as(sender)('connections.request', { userId: target.userId })).rejects.toMatchObject({ code: 'not_found' })
    await nothingWritten()
  })

  it('a block committed while waiting for the pair lock is honored too', async () => {
    const { sender, target } = await pair()
    hooks.wrap = logged([], (t) => userBlock(t, target.userId, sender.userId))
    await expect(as(sender)('connections.request', { userId: target.userId })).rejects.toMatchObject({ code: 'not_found' })
    await nothingWritten()
  })

  it('a provider block committed in that window is honored', async () => {
    const provider = await makeProvider('Alex Rivera')
    const sender = await makeUser('Maya Chen')
    hooks.beforeTx = async () => { await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [provider.providerId, sender.userId]) }
    const target = { userId: provider.userId }
    await expect(as(sender)('connections.request', { userId: target.userId })).rejects.toMatchObject({ code: 'not_found' })
    await nothingWritten()
  })

  it('without a block it behaves as before: sent once, repeats return the same request, an incoming one is reported', async () => {
    const { sender, target } = await pair()
    const first = await as(sender)('connections.request', { userId: target.userId })
    expect(await as(sender)('connections.request', { userId: target.userId })).toEqual(first)
    expect(await requests()).toHaveLength(1)
    expect(await notices()).toHaveLength(1)
    await expect(as(target)('connections.request', { userId: sender.userId })).rejects.toMatchObject({ details: { reason: 'they_asked' } })
  })
})
