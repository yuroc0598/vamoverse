import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, joinedJunior, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined, getAll: () => [] }) }))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: () => undefined }))
const { POST: command } = await import('@/app/api/commands/[name]/route')

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

type Row = { kind: string; hasRecap: boolean; workedOnText: string | null; recapPreview: string | null }
type Body = { data?: { history: Row[] }; error?: { code: string } }

async function post(name: string, token: string | null, body: object = {}) {
  const all: Record<string, string> = { host: 'localhost:3000', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  request.headers = new Headers(all)
  const res = await command(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, body: (await res.json()) as Body }
}

async function past(coach: ProviderActor, who: Actor, over: Record<string, unknown>, hoursAgo: number, startTime: string, playerId?: string) {
  const { sessionIds: [id] } = await makeSeries(coach, { repeatWeekdays: null, startTime, ...over })
  await as(who)('bookings.create', { sessionId: id })
  await startSession(id, hoursAgo)
  await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [id])
  if (playerId) await db.query(`UPDATE bookings SET player_id = $2, player_name = 'Leo Kim' WHERE session_id = $1`, [id, playerId])
  return id
}

describe('history text through the real command route', () => {
  it('player, guardian and coach reads carry workedOnText and recapPreview, others are refused, and the answers are recorded as fixtures', async () => {
    const coach = await makeProvider('Coach Alex', { coaching: true, hitting: true })
    await verifySafety(coach)
    await db.query(`UPDATE providers SET pay_setup_at = now() WHERE id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const priv = await past(coach, maya, { kind: 'private', title: 'Private lesson', capacity: 1 }, 30, '18:00')
    const group = await past(coach, maya, { kind: 'group', title: 'Group clinic', capacity: 4, audience: 'all' }, 54, '17:00')
    await past(coach, maya, { kind: 'hitting', title: 'Paid hitting', capacity: 1 }, 78, '16:00')
    await as(coach)('lessons.setWorkedOn', { sessionId: priv, playerId: maya.playerId, skills: ['serve', 'footwork'] })
    await as(coach)('lessons.saveNote', { sessionId: priv, playerId: maya.playerId, note: 'Great footwork today\nWork on the serve toss before Friday' })
    await as(coach)('lessons.setWorkedOn', { sessionId: group, playerId: maya.playerId, skills: ['volley'] })
    const { dave, leo } = await joinedJunior(coach)
    const kidLesson = await past(coach, dave, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all' }, 100, '15:00', leo.id)
    await as(coach)('lessons.saveNote', { sessionId: kidLesson, playerId: leo.id, note: 'Leo hit the ball cleanly' })
    const t = async (who: Actor | ProviderActor) => (await createSession(db, who.userId, 'app')).token
    const player = await post('lessons.history', await t(maya), { playerId: maya.playerId })
    expect(player.status).toBe(200)
    expect(player.body.data!.history.map((r) => [r.kind, r.workedOnText, r.recapPreview])).toEqual([
      ['private', 'Serve, Footwork', 'Great footwork today'], ['group', 'Volley', null], ['hitting', null, null],
    ])
    const parent = await post('lessons.history', await t(dave), { playerId: leo.id })
    expect(parent.body.data!.history).toEqual([expect.objectContaining({ workedOnText: null, recapPreview: 'Leo hit the ball cleanly' })])
    const coachPage = await post('clients.get', await t(coach), { playerId: maya.playerId })
    expect(coachPage.body.data!.history.map((r) => r.recapPreview)).toEqual(['Great footwork today', null, null])
    const stranger = await post('lessons.history', await t(await makeUser('Stranger')), { playerId: maya.playerId })
    expect(stranger.status).toBe(404)
    expect((await post('lessons.history', null, { playerId: maya.playerId })).status).toBe(401)
    const dir = process.env.RECORD_DIR
    if (dir) {
      mkdirSync(dir, { recursive: true })
      const write = (name: string, body: unknown) => writeFileSync(join(dir, name), `${JSON.stringify(body, null, 2)}\n`)
      write('lessons.history.player.preview.json', player.body)
      write('lessons.history.parent.preview.json', parent.body)
      write('clients.get.coach.history.preview.json', coachPage.body)
    }
  })
})
