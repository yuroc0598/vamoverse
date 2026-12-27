import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { inviteCode, joinedJunior, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const { POST: command } = await import('@/app/api/commands/[name]/route')

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

type Body = { data?: { prepaid: { title: string; rows: Record<string, unknown>[] } | null }; error?: { code: string; message: string } }

async function post(name: string, token: string | null, body: object = {}) {
  const all: Record<string, string> = { host: 'localhost:3000', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  request.headers = new Headers(all)
  const res = await command(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, body: (await res.json()) as Body }
}

const END = new Date(`${daysFromToday(25)}T01:00:00Z`)
const LAST_DAY = new Date(`${daysFromToday(24)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })

async function pack(coachProviderId: string, ownerUserId: string, kinds: string[], duration: number | null, total: number, used: number, expiresAt: Date | null) {
  const packageId = newId('pkg')
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Fixture pack', $3, 8000, $4, $5)`, [packageId, coachProviderId, total, kinds, duration])
  await db.query(`INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)`, [newId('pkp'), packageId, coachProviderId, ownerUserId, kinds, total, duration, used, expiresAt])
}

describe('clients.get prepaid through the real command route', () => {
  it('the coach reads an adult client\'s and a child\'s prepaid, others cannot, and the answers are recorded as fixtures', async () => {
    const coach = await makeProvider('Coach Alex', { coaching: true, hitting: true })
    await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
    const coachToken = (await createSession(db, coach.userId, 'app')).token
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const mayaPlayer = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId]))[0].id
    await pack(coach.providerId, maya.userId, ['private'], 60, 10, 4, END)
    await pack(coach.providerId, maya.userId, ['group', 'hitting'], 90, 5, 0, null)
    const { dave, leo } = await joinedJunior(coach)
    await pack(coach.providerId, dave.userId, ['private'], 45, 6, 1, null)
    const adult = await post('clients.get', coachToken, { playerId: mayaPlayer })
    expect(adult.status).toBe(200)
    expect(adult.body.data!.prepaid!.rows).toHaveLength(2)
    expect(adult.body.data!.prepaid!.rows[0]).toMatchObject({ label: 'Private lessons · 60 min', text: '6 of 10 left', useByText: `Use by ${LAST_DAY}` })
    const child = await post('clients.get', coachToken, { playerId: leo.id })
    expect(child.status).toBe(200)
    expect(child.body.data!.prepaid!.rows).toEqual([expect.objectContaining({ label: 'Private lessons · 45 min', text: '5 of 6 left', useByText: null })])
    const mayaToken = (await createSession(db, maya.userId, 'app')).token
    const outsider = await post('clients.get', mayaToken, { playerId: mayaPlayer })
    expect(outsider.status).toBe(403)
    expect((await post('clients.get', null, { playerId: mayaPlayer })).status).toBe(401)
    const dir = process.env.RECORD_DIR
    if (dir) {
      mkdirSync(dir, { recursive: true })
      const write = (name: string, body: unknown) => writeFileSync(join(dir, name), `${JSON.stringify(body, null, 2)}\n`)
      write('clients.get.coach.prepaid.json', adult.body)
      write('clients.get.coach.prepaid.child.json', child.body)
      write('clients.get.player.error-forbidden.json', outsider.body)
    }
  })
})
