import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { getCommand } from '@/server/commands/run'
import { db } from '@/server/db'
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
const bearerOf = (token: string) => ({ authorization: `Bearer ${token}` })
const keyOf = async (token: string) => (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id
const boundaryOf = async (token: string) => chatBoundaryOf(await keyOf(token))
const picture = async (color = 'red') => `data:image/png;base64,${(await sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).png().toBuffer()).toString('base64')}`
const avatarOf = async (userId: string) => (await db.query<{ avatar_url: string | null }>(`SELECT avatar_url FROM users WHERE id = $1`, [userId]))[0].avatar_url
const photoCount = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM photos`))[0].n

describe('own-photo set and remove carry the rendering session’s boundary when the page sends one', () => {
  it('both commands check a sent boundary on web sessions and are otherwise unchanged', () => {
    for (const name of ['photos.set', 'photos.remove']) {
      expect(getCommand(name)).toMatchObject({ chatBoundary: 'web-session-if-sent', access: 'user', mutates: true })
    }
  })

  it('a matching boundary sets, replaces and removes the photo', async () => {
    const maya = await makeUser('Maya Chen')
    const token = (await createSession(db, maya.userId, 'web')).token
    const chatBoundary = await boundaryOf(token)
    const set = await http('photos.set', cookieOf(token), { image: await picture(), chatBoundary })
    expect(set.status).toBe(200)
    expect(await avatarOf(maya.userId)).toBe(set.body.data.photoUrl)
    const gone = await http('photos.remove', cookieOf(token), { chatBoundary })
    expect(gone.status).toBe(200)
    expect(await avatarOf(maya.userId)).toBeNull()
    expect(await photoCount()).toBe(0)
  })

  it('a boundary from another account or another session of the same account is refused with nothing written', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const mayaSecond = (await createSession(db, maya.userId, 'web')).token
    await as(sam)('photos.set', { image: await picture('blue') })
    const before = [await avatarOf(sam.userId), await photoCount()]
    for (const chatBoundary of [await boundaryOf(mayaToken), await boundaryOf(mayaSecond)]) {
      for (const [name, body] of [['photos.set', { image: await picture(), chatBoundary }], ['photos.remove', { chatBoundary }]] as const) {
        const res = await http(name, cookieOf(samToken), body)
        expect(res.status, name).toBe(401)
        expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
      }
    }
    expect([await avatarOf(sam.userId), await photoCount()]).toEqual(before)
    expect(await avatarOf(maya.userId)).toBeNull()
  })

  it('a sent boundary that is empty, null or malformed is refused and never writes', async () => {
    const maya = await makeUser('Maya Chen')
    const token = (await createSession(db, maya.userId, 'web')).token
    for (const chatBoundary of [null, '', 'x', 7, {}]) {
      expect((await http('photos.set', cookieOf(token), { image: await picture(), chatBoundary })).status).toBe(401)
      expect((await http('photos.remove', cookieOf(token), { chatBoundary })).status).toBe(401)
    }
    expect(await avatarOf(maya.userId)).toBeNull()
    expect(await photoCount()).toBe(0)
  })

  it('calls that send no boundary behave exactly as before: Web cookie, native bearer, and a child’s photo', async () => {
    const dana = await makeUser('Dana Cruz')
    const kid = await as(dana)('family.addJunior', { displayName: 'Leo Cruz', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const cookie = (await createSession(db, dana.userId, 'web')).token
    const bearer = (await createSession(db, dana.userId, 'app')).token
    expect((await http('photos.set', cookieOf(cookie), { image: await picture() })).status).toBe(200)
    expect((await http('photos.set', bearerOf(bearer), { image: await picture('blue') })).status).toBe(200)
    expect((await http('photos.set', cookieOf(cookie), { playerId: kid.id, image: await picture('green') })).status).toBe(200)
    expect((await http('photos.remove', cookieOf(cookie), { playerId: kid.id })).status).toBe(200)
    expect((await http('photos.remove', bearerOf(bearer), {})).status).toBe(200)
  })

  it('a bearer session that sends a boundary is not checked against a web boundary, as for every other if-sent command', async () => {
    const maya = await makeUser('Maya Chen')
    const bearer = (await createSession(db, maya.userId, 'app')).token
    expect((await http('photos.set', bearerOf(bearer), { image: await picture(), chatBoundary: 'anything' })).status).toBe(200)
  })
})
