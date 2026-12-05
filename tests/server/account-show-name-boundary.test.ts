import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'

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
const stored = async (userId: string) => (await db.query(`SELECT show_name_in_new_groups, notify_sms, find_visibility, city FROM users WHERE id = $1`, [userId]))[0]

describe('account.update / account.get and the Web session that rendered the page', () => {
  it('writes and confirms for the session that opened the page: the bound read returns the stored value', async () => {
    const me = await makeUser('Maya Chen')
    const token = (await createSession(db, me.userId, 'web')).token
    const chatBoundary = await boundaryOf(token)
    const written = await http('account.update', cookieOf(token), { showNameInNewGroups: true, chatBoundary })
    expect(written.status).toBe(200)
    const read = await http('account.get', cookieOf(token), { chatBoundary })
    expect(read.status).toBe(200)
    expect(read.body.data.showNameInNewGroups).toBe(true)
    expect((await stored(me.userId)).show_name_in_new_groups).toBe(true)
  })

  it('refuses a write whose boundary belongs to another account or another session, with nothing written, including the other fields of the same request', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const mayaSecond = (await createSession(db, maya.userId, 'web')).token
    const before = JSON.stringify([await stored(maya.userId), await stored(sam.userId)])
    for (const chatBoundary of [await boundaryOf(mayaToken), await boundaryOf(mayaSecond)]) {
      const res = await http('account.update', cookieOf(samToken), { showNameInNewGroups: true, notifySms: false, city: 'Elsewhere', chatBoundary })
      expect(res.status).toBe(401)
      expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
    }
    expect(JSON.stringify([await stored(maya.userId), await stored(sam.userId)])).toBe(before)
  })

  it('refuses a missing-value, empty or null boundary when one is sent, and never writes', async () => {
    const me = await makeUser('Maya Chen')
    const token = (await createSession(db, me.userId, 'web')).token
    for (const chatBoundary of [null, '', 'x', 7, {}]) {
      const res = await http('account.update', cookieOf(token), { showNameInNewGroups: true, chatBoundary })
      expect(res.status).toBe(401)
      expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
    }
    expect((await stored(me.userId)).show_name_in_new_groups).toBe(false)
  })

  it('a Web cookie write that carries the new field without any boundary is refused with nothing written, even beside other fields', async () => {
    const me = await makeUser('Maya Chen')
    const token = (await createSession(db, me.userId, 'web')).token
    const before = JSON.stringify(await stored(me.userId))
    for (const body of [{ showNameInNewGroups: true }, { showNameInNewGroups: false }, { showNameInNewGroups: true, notifySms: false, city: 'Elsewhere' }]) {
      const res = await http('account.update', cookieOf(token), body)
      expect(res.status).toBe(401)
      expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
    }
    expect(JSON.stringify(await stored(me.userId))).toBe(before)
  })

  it('a Web cookie write with the field and a boundary from another account leaves both accounts unchanged (A/B swap)', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const swapped = await http('account.update', cookieOf(samToken), { showNameInNewGroups: true, chatBoundary: await boundaryOf(mayaToken) })
    expect(swapped.status).toBe(401)
    expect((await stored(maya.userId)).show_name_in_new_groups).toBe(false)
    expect((await stored(sam.userId)).show_name_in_new_groups).toBe(false)
  })

  it('a boundary that is sent is always checked, even on a request without the new field, and never writes', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const res = await http('account.update', cookieOf(samToken), { notifySms: false, city: 'Elsewhere', chatBoundary: await boundaryOf(mayaToken) })
    expect(res.status).toBe(401)
    expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
    expect(await stored(sam.userId)).toMatchObject({ notify_sms: true, city: null })
  })

  it('refuses a read bound to another session before returning any account data', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const res = await http('account.get', cookieOf(samToken), { chatBoundary: await boundaryOf(mayaToken) })
    expect(res.status).toBe(401)
    expect(res.body.error.details).toMatchObject({ reason: 'session_changed' })
    expect(JSON.stringify(res.body)).not.toContain('showNameInNewGroups')
    expect(JSON.stringify(res.body)).not.toContain('Sam')
  })

  it('keeps every unbound caller as today: Web without a boundary, and a native token even with a stray boundary', async () => {
    const me = await makeUser('Maya Chen')
    const web = (await createSession(db, me.userId, 'web')).token
    const app = (await createSession(db, me.userId, 'app')).token
    expect((await http('account.update', cookieOf(web), { findVisibility: 'connections' })).status).toBe(200)
    expect((await http('account.update', cookieOf(web), { city: 'Oakland', notifySms: false })).status).toBe(200)
    expect((await http('account.update', bearerOf(app), { showNameInNewGroups: true })).status).toBe(200)
    expect((await http('account.get', cookieOf(web), {})).body.data).toMatchObject({ findVisibility: 'connections', city: 'Oakland', showNameInNewGroups: true })
    expect((await http('account.update', bearerOf(app), { showNameInNewGroups: false, chatBoundary: 'ignored-for-native' })).status).toBe(200)
    expect((await http('account.get', bearerOf(app), { chatBoundary: 'ignored-for-native' })).body.data.showNameInNewGroups).toBe(false)
  })

  it('a stale-cookie swap between write and read: the write lands for the opening session, the later read under another cookie is refused and never reported as confirmation', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const chatBoundary = await boundaryOf(mayaToken)
    expect((await http('account.update', cookieOf(mayaToken), { showNameInNewGroups: true, chatBoundary })).status).toBe(200)
    const swapped = await http('account.get', cookieOf(samToken), { chatBoundary })
    expect(swapped.status).toBe(401)
    expect((await stored(sam.userId)).show_name_in_new_groups).toBe(false)
    expect((await stored(maya.userId)).show_name_in_new_groups).toBe(true)
  })
})
