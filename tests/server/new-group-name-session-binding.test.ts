import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { db } from '@/server/db'
import { saveNewGroupName } from '@/lib/new-group-name'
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

class CommandError extends Error { constructor(message: string, readonly status: number) { super(message) } }
const ORIGIN = 'http://localhost:3000'
async function http(name: string, token: string, body: unknown) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', cookie: `${webCookieName()}=${token}`, origin: ORIGIN }
  request.headers = new Headers(all)
  const res = await command(new NextRequest(`${ORIGIN}/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  const payload = await res.json()
  if (!res.ok) throw new CommandError(payload.error?.message || 'Something went wrong.', res.status)
  return payload.data
}
const keyOf = async (token: string) => (await db.query<{ id: string }>(`SELECT id FROM auth_sessions WHERE access_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, [token]))[0].id
const stored = async (userId: string) => (await db.query<{ v: boolean }>(`SELECT show_name_in_new_groups AS v FROM users WHERE id = $1`, [userId]))[0].v

const ioFor = (writeToken: string, readToken: string) => ({
  write: (input: { showNameInNewGroups: boolean; chatBoundary: string }) => http('account.update', writeToken, input),
  read: (input: { chatBoundary: string }) => http('account.get', readToken, input),
})

describe('the new-group client save against the real account commands and the Web session that rendered the page', () => {
  it('the rendering session writes and the bound read confirms', async () => {
    const maya = await makeUser('Maya Chen')
    const token = (await createSession(db, maya.userId, 'web')).token
    const boundary = chatBoundaryOf(await keyOf(token))
    expect(await saveNewGroupName(true, boundary, ioFor(token, token))).toEqual({ kind: 'confirmed', value: true, error: null })
    expect(await stored(maya.userId)).toBe(true)
  })

  it('a stale tab whose cookie now belongs to another account is refused before the write, leaving both accounts unchanged', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    const renderedBoundary = chatBoundaryOf(await keyOf(mayaToken))
    const outcome = await saveNewGroupName(true, renderedBoundary, ioFor(samToken, samToken))
    expect(outcome).toMatchObject({ kind: 'denied' })
    expect(await stored(maya.userId)).toBe(false)
    expect(await stored(sam.userId)).toBe(false)
  })

  it('an account swap between the write and the read is a denial and never reports the other cookie value', async () => {
    const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
    const mayaToken = (await createSession(db, maya.userId, 'web')).token
    const samToken = (await createSession(db, sam.userId, 'web')).token
    await http('account.update', samToken, { showNameInNewGroups: true, chatBoundary: chatBoundaryOf(await keyOf(samToken)) })
    const outcome = await saveNewGroupName(true, chatBoundaryOf(await keyOf(mayaToken)), ioFor(mayaToken, samToken))
    expect(outcome).toMatchObject({ kind: 'denied' })
    expect(await stored(maya.userId)).toBe(true)
    expect(await stored(sam.userId)).toBe(true)
  })

  it('a payload that is not a boolean from the real read cannot happen on the new server, but an older read without the field stays unconfirmed', async () => {
    const maya = await makeUser('Maya Chen')
    const token = (await createSession(db, maya.userId, 'web')).token
    const boundary = chatBoundaryOf(await keyOf(token))
    const io = { write: ioFor(token, token).write, read: async () => ({ displayName: 'x' }) }
    expect(await saveNewGroupName(true, boundary, io)).toEqual({ kind: 'unconfirmed' })
  })
})
