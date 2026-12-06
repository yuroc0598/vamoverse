import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { db } from '@/server/db'
import { emptyLevel, levelPayload } from '@/components/level-fields'
import { accountInput } from '@/lib/profile-fields'
import { playerDraftPatch } from '@/lib/player-draft'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))

const { POST: command } = await import('@/app/api/commands/[name]/route')

beforeEach(resetDb)

const ORIGIN = 'http://localhost:3000'

async function http(name: string, headers: Record<string, string>, body: unknown = {}) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', ...headers }
  request.headers = new Headers(all)
  const req = new NextRequest(`${ORIGIN}/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) })
  const res = await command(req, { params: Promise.resolve({ name }) })
  return { status: res.status, body: await res.json() }
}

const cookieOf = (token: string) => ({ cookie: `${webCookieName()}=${token}`, origin: ORIGIN })
const keyOf = async (token: string) => (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id
const boundaryOf = async (token: string) => chatBoundaryOf(await keyOf(token))
const row = async (userId: string) => (await db.query(`SELECT display_name, username, email, city, notify_email, notify_sms, notify_push FROM users WHERE id = $1`, [userId]))[0]
const player = async (playerId: string) => (await db.query(`SELECT gender, ntrp, wtn, utr_singles, tier FROM players WHERE id = $1`, [playerId]))[0]

describe('every self-targeted Profile and Notifications write, and its reconciling read, is bound to the rendering session', () => {
  const writes: [string, Record<string, unknown>][] = [
    ['name', accountInput.name('Maya Z')], ['username', accountInput.username('maya_z')], ['email', accountInput.email('maya@elsewhere.test')],
    ['city', accountInput.city('Elsewhere')], ['notify email', { notifyEmail: false }], ['notify sms', { notifySms: false }], ['notify push', { notifyPush: false }],
  ]

  it.each(writes)('%s: a boundary from another account or another session of the same account is refused with nothing written', async (_label, body) => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const mayaSecond = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const before = JSON.stringify([await row(maya.userId), await row(sam.userId)])
    for (const chatBoundary of [await boundaryOf(mayaToken), await boundaryOf(mayaSecond)]) {
      const res = await http('account.update', cookieOf(samToken), { ...body, chatBoundary })
      expect(res.status).toBe(401)
      expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
    }
    expect(JSON.stringify([await row(maya.userId), await row(sam.userId)])).toBe(before)
  })

  it.each(writes)('%s: the boundary of the session that sent it writes only that account', async (_label, body) => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const token = (await createSession(db, maya.userId, 'web')).token
    const untouched = JSON.stringify(await row(sam.userId))
    const res = await http('account.update', cookieOf(token), { ...body, chatBoundary: await boundaryOf(token) })
    expect(res.status).toBe(200)
    expect(JSON.stringify(await row(sam.userId))).toBe(untouched)
  })

  it('the authoritative account read is bound the same way and refuses another session’s boundary', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const refused = await http('account.get', cookieOf(samToken), { chatBoundary: await boundaryOf(mayaToken) })
    expect(refused.status).toBe(401)
    expect(refused.body.error.details).toMatchObject({ reason: 'session_changed' })
    const own = await http('account.get', cookieOf(samToken), { chatBoundary: await boundaryOf(samToken) })
    expect(own.status).toBe(200)
    expect(own.body.data.displayName).toBe('Sam Okafor')
  })
})

describe('the player profile patch through the real command', () => {
  it('a gender-only patch leaves every rating alone, and a rating-only patch leaves gender alone', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('players.update', { playerId: maya.playerId!, ntrp: 3.5, wtn: 20, gender: 'female' })
    const base = await player(maya.playerId!)
    expect(base).toMatchObject({ gender: 'female', ntrp: 3.5, wtn: 20 })
    const committed = { gender: 'female', level: { ...emptyLevel(), ntrp: '3.5', wtn: '20' } }
    const genderOnly = playerDraftPatch(committed, { ...committed, gender: 'male' }, levelPayload)
    expect(genderOnly).toEqual({ gender: 'male' })
    await as(maya)('players.update', { playerId: maya.playerId!, ...genderOnly } as never)
    expect(await player(maya.playerId!)).toMatchObject({ gender: 'male', ntrp: 3.5, wtn: 20 })
    const ratingOnly = playerDraftPatch(committed, { ...committed, level: { ...committed.level, ntrp: '4.0' } }, levelPayload)
    expect(ratingOnly).toEqual({ ntrp: '4.0' })
    await as(maya)('players.update', { playerId: maya.playerId!, ...ratingOnly } as never)
    expect(await player(maya.playerId!)).toMatchObject({ gender: 'male', ntrp: 4, wtn: 20 })
  })

  it('a stale form that changes only gender cannot overwrite a rating changed elsewhere since', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('players.update', { playerId: maya.playerId!, ntrp: 3.5 })
    const stale = { gender: '', level: { ...emptyLevel(), ntrp: '3.5' } }
    await as(maya)('players.update', { playerId: maya.playerId!, ntrp: 4.5 })
    await as(maya)('players.update', { playerId: maya.playerId!, ...playerDraftPatch(stale, { ...stale, gender: 'female' }, levelPayload) } as never)
    expect(await player(maya.playerId!)).toMatchObject({ gender: 'female', ntrp: 4.5 })
  })

  it('adding a rating to a level player and removing the last rating for a level each go through as one patch', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('players.update', { playerId: maya.playerId!, ntrp: 3.5 })
    const levelOnly = { gender: '', level: { ...emptyLevel(), tier: 'intermediate' } }
    await as(maya)('players.update', { playerId: maya.playerId!, ...playerDraftPatch({ gender: '', level: { ...emptyLevel(), ntrp: '3.5' } }, levelOnly, levelPayload) } as never)
    expect(await player(maya.playerId!)).toMatchObject({ ntrp: null, tier: 'intermediate' })
    const rated = { gender: '', level: { ...emptyLevel(), tier: 'intermediate', ntrp: '3.5' } }
    await as(maya)('players.update', { playerId: maya.playerId!, ...playerDraftPatch(levelOnly, rated, levelPayload) } as never)
    expect(await player(maya.playerId!)).toMatchObject({ ntrp: 3.5, tier: null })
  })

  it('a patch aimed at another person’s player is refused and writes nothing', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    await as(sam)('players.update', { playerId: sam.playerId!, ntrp: 3.5 })
    const before = await player(sam.playerId!)
    await expect(as(maya)('players.update', { playerId: sam.playerId!, gender: 'male' })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await player(sam.playerId!)).toEqual(before)
  })

  it('the exact player authorises the authoritative read: another account’s family list does not contain this player', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    expect((await as(sam)('family.list', {})).some((p) => p.id === maya.playerId)).toBe(false)
    expect((await as(maya)('family.list', {})).some((p) => p.id === maya.playerId)).toBe(true)
  })
})
