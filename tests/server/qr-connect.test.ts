import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { block, blockUser } from '@/server/modules/clients/blocks'
import { openAdultQr, sealAdultQr } from '@/server/modules/connections/qr-code'
import type { Actor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => vi.unstubAllEnvs())

const unavailable = { available: false }

async function share(actor: Actor) {
  const result = await as(actor)('qr.mine', {})
  if (!result.eligible) throw new Error('Expected an eligible share')
  return result
}

async function requests() {
  return db.query(`SELECT from_user_id AS sender, to_user_id AS recipient, status, note FROM connection_requests ORDER BY created_at`)
}

async function expectUnavailable(viewer: Actor, code: unknown) {
  expect(await as(viewer)('qr.resolve', { code })).toEqual(unavailable)
  expect(await as(viewer)('qr.connect', { code })).toEqual(unavailable)
}

const tamper = (code: string) => code.slice(0, 10) + (code[10] === 'A' ? 'B' : 'A') + code.slice(11)
const codeFromFixture = (actor: Actor) => sealAdultQr(actor.userId)!

describe('adult QR Connect', () => {
  it('mints an opaque self link; reopening does not invalidate a previously shared link', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const child = await as(owner)('family.addJunior', { displayName: 'Junior Player', birthDate: '2015-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const first = await share(owner)
    const second = await as(owner)('qr.mine', { userId: viewer.userId, playerId: child.id } as never)
    expect(first.code).toMatch(/^q1_[A-Za-z0-9_-]{86}$/)
    expect(first.path).toBe(`/q/${first.code}`)
    expect(first.code).not.toContain(owner.userId)
    expect(first.code).not.toContain(owner.username)
    expect(second).toMatchObject({ eligible: true })
    if (!second.eligible) throw new Error('Expected a second share')
    expect(second.code).not.toBe(first.code)
    const preview = { available: true, name: owner.displayName, photoUrl: null, state: 'none' }
    expect(await as(viewer)('qr.resolve', { code: first.code })).toEqual(preview)
    expect(await as(viewer)('qr.resolve', { code: second.code })).toEqual(preview)
    expect(await requests()).toEqual([])
  })

  it('reveals only the allowed preview and bypasses Find only on explicit QR submit', async () => {
    const owner = await makeUser('Hidden Adult')
    const viewer = await makeUser('Adult Scanner')
    await as(owner)('account.update', { findVisibility: 'none' })
    const photoUrl = 'https://images.example.com/avatar.png'
    await db.query('UPDATE users SET avatar_url = $2 WHERE id = $1', [owner.userId, photoUrl])
    const { code } = await share(owner)
    await expect(as(viewer)('connections.request', { userId: owner.userId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(viewer)('qr.resolve', { code })).toEqual({ available: true, name: owner.displayName, photoUrl, state: 'none' })
    expect(await (as(owner)('connections.requests', {}))).toEqual({ incoming: [], outgoing: [], past: [] })
    expect(await requests()).toEqual([])
    expect(await Promise.all([as(viewer)('qr.connect', { code }), as(viewer)('qr.connect', { code })])).toEqual([{ state: 'sent' }, { state: 'sent' }])
    expect(await requests()).toEqual([{ sender: viewer.userId, recipient: owner.userId, status: 'pending', note: null }])
    expect(await db.query('SELECT 1 FROM connections')).toEqual([])
    expect(await db.query('SELECT user_id, kind, link FROM notifications')).toEqual([{ user_id: owner.userId, kind: 'connection.request', link: '/messages?filter=requests' }])
    await expect(as(viewer)('connections.request', { userId: owner.userId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query('SELECT find_visibility FROM users WHERE id = $1', [owner.userId])).toEqual([{ find_visibility: 'none' }])
    expect(await as(viewer)('qr.resolve', { code })).toMatchObject({ state: 'sent' })
    const { incoming: [{ requestId }] } = await as(owner)('connections.requests', {})
    await expect(as(viewer)('connections.accept', { requestId })).rejects.toMatchObject({ code: 'not_found' })
    await as(owner)('connections.accept', { requestId })
    expect(await as(viewer)('qr.resolve', { code })).toMatchObject({ state: 'connected' })
    expect(await as(viewer)('qr.connect', { code })).toEqual({ state: 'connected' })
    expect(await requests()).toEqual([{ sender: viewer.userId, recipient: owner.userId, status: 'accepted', note: null }])
  })

  it('reuses an existing incoming request without accepting or sending anything', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const { code } = await share(owner)
    const other = await share(viewer)
    expect(await as(owner)('qr.connect', { code: other.code })).toEqual({ state: 'sent' })
    expect(await as(viewer)('qr.resolve', { code })).toMatchObject({ state: 'received' })
    expect(await as(viewer)('qr.connect', { code })).toEqual({ state: 'received' })
    expect(await requests()).toEqual([{ sender: owner.userId, recipient: viewer.userId, status: 'pending', note: null }])
    expect(await db.query('SELECT 1 FROM connections')).toEqual([])
    expect(await db.query('SELECT kind FROM notifications')).toEqual([{ kind: 'connection.request' }])
  })

  it('uses the existing silent-decline and expiration rules', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const { code } = await share(owner)
    await as(viewer)('qr.connect', { code })
    const { incoming: [{ requestId }] } = await as(owner)('connections.requests', {})
    await as(owner)('connections.decline', { requestId })
    expect(await as(viewer)('qr.connect', { code })).toEqual({ state: 'sent' })
    expect(await requests()).toMatchObject([{ status: 'declined' }])
    await db.query(`UPDATE connection_requests SET created_at = now() - interval '31 days' WHERE id = $1`, [requestId])
    expect(await as(viewer)('qr.resolve', { code })).toMatchObject({ state: 'none' })
    expect(await as(viewer)('qr.connect', { code })).toEqual({ state: 'sent' })
    expect(await requests()).toMatchObject([{ status: 'declined' }, { status: 'pending' }])
  })

  it('keeps malformed, tampered, noncanonical, wrong-key, and self codes neutral', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const { code } = await share(owner)
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const noncanonical = code.slice(0, -1) + alphabet[alphabet.indexOf(code.at(-1)!) + 1]
    expect(Buffer.from(noncanonical.slice(3), 'base64url')).toEqual(Buffer.from(code.slice(3), 'base64url'))
    for (const invalid of [undefined, null, {}, 42, code.slice(1), code + '=', tamper(code), noncanonical, owner.userId]) await expectUnavailable(viewer, invalid)
    await expectUnavailable(owner, code)
    expect(openAdultQr(code)).toBe(owner.userId)
    vi.stubEnv('LINK_SECRET', 'another-test-only-qr-key')
    await expectUnavailable(viewer, code)
    expect(await requests()).toEqual([])
  })

  it('excludes unonboarded, underage, deleted and provider targets and scanners without verified adult accounts', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const underage = await makeUser('Ineligible Sharer')
    const unfinished = await makeUser('Unfinished', { onboard: false })
    const unverified = await makeUser('Unverified', { verified: false, onboard: false })
    const provider = await makeProvider('Provider')
    const deleted = await makeUser('Deleted')
    const deletedCode = (await share(deleted)).code
    await db.query('UPDATE users SET adult_confirmed_at = NULL WHERE id = $1', [underage.userId])
    await db.query('UPDATE users SET deleted_at = now() WHERE id = $1', [deleted.userId])
    for (const [ineligible, code] of [[underage, codeFromFixture(underage)], [unfinished, codeFromFixture(unfinished)], [deleted, deletedCode], [provider, codeFromFixture(provider)]] as const) {
      expect(await as(ineligible)('qr.mine', {})).toEqual({ eligible: false })
      await expectUnavailable(viewer, code)
    }
    for (const scanner of [underage, unfinished, unverified, deleted]) await expectUnavailable(scanner, (await share(owner)).code)
    expect(await requests()).toEqual([])
  })

  it.each([false, true])('revalidates both directions of user blocks at submit (reverse=%s)', async (reverse) => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const { code } = await share(owner)
    expect(await as(viewer)('qr.resolve', { code })).toMatchObject({ state: 'none' })
    await db.query('INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)', reverse ? [viewer.userId, owner.userId] : [owner.userId, viewer.userId])
    await expectUnavailable(viewer, code)
    expect(await requests()).toEqual([])
  })

  it('allows eligible provider scanners but preserves provider blocks and the provider invite path', async () => {
    const owner = await makeUser('Adult Sharer')
    const provider = await makeProvider('Provider Scanner')
    const { code } = await share(owner)
    expect(await as(provider)('qr.resolve', { code })).toMatchObject({ state: 'none' })
    await db.query('INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)', [provider.providerId, owner.userId])
    await expectUnavailable(provider, code)
    const existing = await as(provider)('invites.page', {})
    expect(existing).toBeDefined()
    expect(await requests()).toEqual([])
  })

  it.each(['scanner', 'recipient'] as const)('rejects a pending QR request after the %s blocks, without accepting or writing side effects', async (direction) => {
    const recipient = await makeUser('Adult Sharer')
    const scanner = await makeUser('Adult Scanner')
    const { code } = await share(recipient)
    expect(await as(scanner)('qr.connect', { code })).toEqual({ state: 'sent' })
    const { incoming: [{ requestId }] } = await as(recipient)('connections.requests', {})
    const [blocker, blocked] = direction === 'scanner' ? [scanner, recipient] : [recipient, scanner]
    await tx((t) => blockUser(t, blocker.userId, blocked.userId))
    await expect(as(recipient)('connections.accept', { requestId })).rejects.toMatchObject({ code: 'not_found', message: 'Request not found.' })
    expect(await db.query('SELECT status, decided_at FROM connection_requests WHERE id = $1', [requestId])).toEqual([{ status: 'pending', decided_at: null }])
    expect(await db.query('SELECT 1 FROM connections')).toEqual([])
    expect(await db.query('SELECT 1 FROM conversations')).toEqual([])
    expect(await db.query('SELECT 1 FROM messages')).toEqual([])
    expect(await db.query('SELECT kind FROM notifications')).toEqual([{ kind: 'connection.request' }])
  })

  it.each(['sender', 'recipient'] as const)('rejects an existing request after a provider %s blocks', async (providerSide) => {
    const adult = await makeUser('Adult Player')
    const provider = await makeProvider('Provider')
    const recipient = providerSide === 'sender' ? adult : provider
    if (providerSide === 'sender') {
      expect(await as(provider)('qr.connect', { code: (await share(adult)).code })).toEqual({ state: 'sent' })
    } else {
      await as(provider)('account.update', { findVisibility: 'everyone' })
      await as(adult)('connections.request', { userId: provider.userId })
    }
    const { incoming: [{ requestId }] } = await as(recipient)('connections.requests', {})
    await tx((t) => block(t, provider.providerId, adult.userId))
    await expect(as(recipient)('connections.accept', { requestId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query('SELECT status, decided_at FROM connection_requests WHERE id = $1', [requestId])).toEqual([{ status: 'pending', decided_at: null }])
    expect(await db.query('SELECT 1 FROM connections')).toEqual([])
    expect(await db.query('SELECT 1 FROM conversations')).toEqual([])
    expect(await db.query('SELECT kind FROM notifications')).toEqual([{ kind: 'connection.request' }])
  })

  it('shares the generic request limit and bounds the resolve command independently', async () => {
    const owner = await makeUser('Adult Sharer')
    const viewer = await makeUser('Adult Scanner')
    const another = await makeUser('Findable Adult')
    await as(another)('account.update', { findVisibility: 'everyone' })
    const { code } = await share(owner)
    await db.query('INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 19)', [`connections.request:${viewer.userId}`])
    expect(await as(viewer)('qr.connect', { code })).toEqual({ state: 'sent' })
    await expect(as(viewer)('connections.request', { userId: another.userId })).rejects.toMatchObject({ code: 'rate_limited' })
    expect(await as(viewer)('qr.connect', { code })).toEqual({ state: 'sent' })
    await db.query('INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 60)', [`qr.resolve:${viewer.userId}`])
    await expect(as(viewer)('qr.resolve', { code: 'invalid' })).rejects.toMatchObject({ code: 'rate_limited' })
  })
})
