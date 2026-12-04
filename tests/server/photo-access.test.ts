import sharp from 'sharp'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { GET } from '@/app/api/photos/[id]/route'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const picture = async (color: string) => (await sharp({ create: { width: 600, height: 600, channels: 3, background: color } }).png().toBuffer()).toString('base64')
const idOf = (url: string) => url.split('/').pop()!
const token = async (actor: Actor) => (await createSession(db, actor.userId, 'app')).token
const resetOnlyToken = async (actor: Actor) => (await createSession(db, actor.userId, 'app', { passwordResetUntil: new Date(Date.now() + 15 * 60_000) })).token

async function read(url: string, auth: { bearer?: string; cookie?: string } = {}) {
  const headers: Record<string, string> = {}
  if (auth.bearer !== undefined) headers.authorization = `Bearer ${auth.bearer}`
  if (auth.cookie) headers.cookie = `${webCookieName()}=${auth.cookie}`
  const res = await GET(new NextRequest(`http://localhost${url}`, { headers }), { params: Promise.resolve({ id: idOf(url) }) })
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: Buffer.from(await res.arrayBuffer()) }
}

const DENIED = { status: 404, body: 'Not found', cache: 'no-store' }
const denied = (r: Awaited<ReturnType<typeof read>>) => ({ status: r.status, body: r.body.toString(), cache: r.headers['cache-control'] })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const otherCoach = await makeProvider('Zed Park')
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Juniors', audience: 'juniors', capacity: 6, repeatWeekdays: null, levelTiers: ['green_ball'] })
  const [dave, sara, maya] = [await makeUser('Dave Kim'), await makeUser('Sara Lee'), await makeUser('Maya Chen')]
  const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } }))!
  const leo = (await as(sara)('family.addJunior', { displayName: 'Leo Lee', birthDate: '2014-05-05', guardianConsent: true, level: { tier: 'green_ball' } }))!
  const kidUrl = (await as(dave)('photos.set', { playerId: mia.id, image: await picture('red') })).photoUrl
  const adultUrl = (await as(maya)('photos.set', { image: await picture('blue') })).photoUrl
  await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
  await as(sara)('bookings.create', { sessionId, playerIds: [leo.id] })
  return { coach, otherCoach, dave, sara, maya, mia, leo, kidUrl, adultUrl }
}

describe('a kid’s photo bytes are read-time authorized', () => {
  it('serves the parent (bearer and cookie) and the active coach as private no-store JPEG', async () => {
    const w = await world()
    for (const auth of [{ bearer: await token(w.dave) }, { cookie: await token(w.dave) }, { bearer: await token(w.coach) }]) {
      const r = await read(w.kidUrl, auth)
      expect(r.status).toBe(200)
      expect(r.headers['content-type']).toBe('image/jpeg')
      expect(r.headers['cache-control']).toBe('private, no-store')
      expect(r.headers.vary).toMatch(/Authorization/i)
      expect(r.headers.vary).toMatch(/Cookie/i)
      expect(r.headers['x-content-type-options']).toBe('nosniff')
      expect((await sharp(r.body).metadata()).format).toBe('jpeg')
    }
  })

  it('answers every other viewer with the same generic 404: unrelated family, other coach, signed out, bad tokens, bad ids', async () => {
    const w = await world()
    const bearerExpired = await token(w.dave)
    await db.query(`UPDATE auth_sessions SET access_expires_at = now() - interval '1 second' WHERE user_id = $1`, [w.dave.userId])
    const attempts = [
      await read(w.kidUrl, { bearer: await token(w.sara) }),
      await read(w.kidUrl, { cookie: await token(w.sara) }),
      await read(w.kidUrl, { bearer: await token(w.otherCoach) }),
      await read(w.kidUrl),
      await read(w.kidUrl, { bearer: bearerExpired }),
      await read(w.kidUrl, { bearer: 'garbage' }),
      await read(w.kidUrl, { bearer: '' }),
      await read('/api/photos/pho_00000000000000000000000000000000', { bearer: await token(w.dave) }),
      await read('/api/photos/not-an-id'),
      await read('/api/photos/pho_zzzz'),
    ]
    for (const r of attempts) expect(denied(r)).toEqual(DENIED)
    expect(new Set(attempts.map((r) => JSON.stringify(r.headers))).size).toBe(1)
    expect(new Set(attempts.map((r) => r.body.length)).size).toBe(1)
  })

  it('stops serving the coach the moment the relationship is archived, and nobody once the kid is removed or the photo is no longer current', async () => {
    const w = await world()
    const coachToken = await token(w.coach)
    const daveToken = await token(w.dave)
    expect((await read(w.kidUrl, { bearer: coachToken })).status).toBe(200)
    await as(w.coach)('clients.update', { playerId: w.mia.id, status: 'archived' })
    expect(denied(await read(w.kidUrl, { bearer: coachToken }))).toEqual(DENIED)
    expect((await read(w.kidUrl, { bearer: daveToken })).status).toBe(200)
    await as(w.coach)('clients.update', { playerId: w.mia.id, status: 'active' })
    expect((await read(w.kidUrl, { bearer: coachToken })).status).toBe(200)

    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.mia.id])
    expect(denied(await read(w.kidUrl, { bearer: daveToken }))).toEqual(DENIED)
    expect(denied(await read(w.kidUrl, { bearer: coachToken }))).toEqual(DENIED)
    await db.query(`UPDATE players SET removed_at = NULL WHERE id = $1`, [w.mia.id])
    expect((await read(w.kidUrl, { bearer: daveToken })).status).toBe(200)

    await db.query(`UPDATE players SET avatar_url = NULL WHERE id = $1`, [w.mia.id])
    expect(denied(await read(w.kidUrl, { bearer: daveToken }))).toEqual(DENIED)
    expect(denied(await read(w.kidUrl, { bearer: coachToken }))).toEqual(DENIED)
  })

  it('a password-reset-only session reads no kid photo, for the parent or the coach, but a normal session still does', async () => {
    const w = await world()
    for (const who of [w.dave, w.coach]) {
      expect(denied(await read(w.kidUrl, { bearer: await resetOnlyToken(who) }))).toEqual(DENIED)
      expect(denied(await read(w.kidUrl, { cookie: await resetOnlyToken(who) }))).toEqual(DENIED)
      expect((await read(w.kidUrl, { bearer: await token(who) })).status).toBe(200)
    }
    expect((await read(w.adultUrl, { bearer: await resetOnlyToken(w.maya) })).status).toBe(200)
  })

  it('a replaced photo’s old link is gone for everyone, including the parent', async () => {
    const w = await world()
    const daveToken = await token(w.dave)
    const next = (await as(w.dave)('photos.set', { playerId: w.mia.id, image: await picture('green') })).photoUrl
    expect(next).not.toBe(w.kidUrl)
    expect(denied(await read(w.kidUrl, { bearer: daveToken }))).toEqual(DENIED)
    expect((await read(next, { bearer: daveToken })).status).toBe(200)
  })

  it('leaves adult photos as they were: link holders get them, cached for a year', async () => {
    const w = await world()
    for (const auth of [{}, { bearer: await token(w.sara) }, { bearer: 'garbage' }, { bearer: await token(w.maya) }]) {
      const r = await read(w.adultUrl, auth)
      expect(r.status).toBe(200)
      expect(r.headers['cache-control']).toBe('private, max-age=31536000, immutable')
      expect(r.headers.vary).toBeUndefined()
    }
  })

  it('never puts a kid’s photo link in what an unrelated family or coach can discover or open', async () => {
    const w = await world()
    const seen = JSON.stringify([
      await as(w.sara)('players.search', { query: 'Kim' }), await as(w.sara)('players.search', { query: 'Mia' }), await as(w.sara)('family.list', {}), await as(w.sara)('me.get', {}),
      await as(w.otherCoach)('players.search', { query: 'Kim' }), await as(w.otherCoach)('clients.list', {}), await as(w.maya)('players.search', { query: 'Kim' }),
    ])
    expect(seen).not.toContain(idOf(w.kidUrl))
    await expect(as(w.otherCoach)('people.get', { playerId: w.mia.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.sara)('people.get', { playerId: w.mia.id })).rejects.toBeTruthy()
  })
})
