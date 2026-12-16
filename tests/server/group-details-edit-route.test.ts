import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { createSession } from '@/server/auth/sessions'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { enqueue } from '@/server/modules/notifications/outbox'
import { getCommand } from '@/server/commands/run'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers(), later: [] as (() => unknown)[] }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}))
vi.mock('next/server', async (load) => ({ ...(await load<typeof import('next/server')>()), after: (fn: () => unknown) => { request.later.push(fn) } }))

const { POST: command } = await import('@/app/api/commands/[name]/route')

async function call(name: string, token: string, body: object) {
  const all = { host: 'localhost:3000', 'content-type': 'application/json', authorization: `Bearer ${token}` }
  request.headers = new Headers(all)
  const res = await command(new NextRequest(`http://localhost:3000/api/commands/${name}`, { method: 'POST', headers: all, body: JSON.stringify(body) }), { params: Promise.resolve({ name }) })
  return { status: res.status, body: await res.json() }
}

const flushAfter = async () => {
  const fns = request.later.splice(0)
  for (const fn of fns) await fn()
  return fns.length
}

const pendingRow = async (key: string) => (await db.query<{ row: string }>(`SELECT row_to_json(n)::text AS row FROM notifications n WHERE dedupe_key = $1`, [key]))[0].row

beforeEach(async () => {
  await resetDb()
  request.later.length = 0
})

afterEach(() => vi.restoreAllMocks())

describe('POST /api/commands/messages.updateGroupDetails never runs the opportunistic delivery pump', () => {
  it('is still a mutating command in the catalog and keeps the pump for every other mutating command', () => {
    expect(getCommand('messages.updateGroupDetails')).toMatchObject({ mutates: true, access: 'user' })
    expect(getCommand('messages.updateGroupDetails')!.pumpsDelivery).toBe(false)
    expect(getCommand('messages.mute')).toMatchObject({ mutates: true })
    expect(getCommand('messages.mute')!.pumpsDelivery).toBeUndefined()
  })

  it('leaves an existing pending outbox item untouched after a changed Save and a no-op Save, while an ordinary mutating command still pumps it', async () => {
    const email = vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const series = await makeSeries(coach, {
      title: 'Clinic', audience: 'all', capacity: 10, description: 'Drills and points', locationName: 'Fremont Courts', locationNote: 'Park by gate B',
      repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
    })
    await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
    const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
    while ((await db.query(`SELECT 1 FROM notifications WHERE email_status = 'pending' OR sms_status = 'pending' OR push_status = 'pending'`)).length) {
      await db.query(`UPDATE notifications SET email_status = 'skipped', sms_status = 'skipped', push_status = 'skipped'`)
    }
    await enqueue(db, { userId: maya.userId, kind: 'message.new', title: 'Waiting', body: 'Existing pending item', dedupeKey: 'route-pending' })
    const before = await pendingRow('route-pending')
    const coachToken = (await createSession(db, coach.userId, 'app')).token
    const mayaToken = (await createSession(db, maya.userId, 'app')).token
    const save = { threadId, time: 'Saturdays 9:00 AM', place: { name: 'Riverside Courts', note: 'Court 4' }, description: 'Bring water', plan: null }

    const changed = await call('messages.updateGroupDetails', coachToken, save)
    expect(changed).toMatchObject({ status: 200, body: { data: { changed: true } } })
    await flushAfter()
    expect(await pendingRow('route-pending')).toBe(before)

    const same = await call('messages.updateGroupDetails', coachToken, save)
    expect(same).toMatchObject({ status: 200, body: { data: { changed: false } } })
    await flushAfter()
    expect(await pendingRow('route-pending')).toBe(before)
    expect(email).not.toHaveBeenCalled()
    expect(sms).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()

    const refused = await call('messages.updateGroupDetails', mayaToken, save)
    expect(refused.status).toBe(403)
    await flushAfter()
    expect(await pendingRow('route-pending')).toBe(before)

    const control = await call('messages.mute', mayaToken, { threadId, muted: true })
    expect(control.status).toBe(200)
    expect(await flushAfter()).toBeGreaterThan(0)
    expect(await pendingRow('route-pending')).not.toBe(before)
  }, 60_000)
})
