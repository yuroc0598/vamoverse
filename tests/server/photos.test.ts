import sharp from 'sharp'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { GET } from '@/app/api/photos/[id]/route'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const picture = async (color = 'red') => (await sharp({ create: { width: 900, height: 600, channels: 3, background: color } }).png().toBuffer()).toString('base64')
const fetchPhoto = (url: string) => GET(new NextRequest(`http://localhost${url}`), { params: Promise.resolve({ id: url.split('/').pop()! }) })
const photoCount = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM photos`))[0].n
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

describe('profile photos', () => {
  it('saves your photo as a 512px JPEG behind a random link, and replaces or removes it', async () => {
    const maya = await makeUser('Maya')
    const { photoUrl } = await as(maya)('photos.set', { image: `data:image/png;base64,${await picture()}` })
    expect(photoUrl).toMatch(/^\/api\/photos\/pho_[0-9a-f]{32}$/)
    expect(await as(maya)('account.get', {})).toMatchObject({ photoUrl })
    const res = await fetchPhoto(photoUrl)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('cache-control')).toContain('max-age')
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(['jpeg', 512, 512, undefined])
    const changed = await as(maya)('photos.set', { image: await picture('blue') })
    expect(changed.photoUrl).not.toBe(photoUrl)
    expect((await fetchPhoto(photoUrl)).status).toBe(404)
    expect(await photoCount()).toBe(1)
    expect(await as(maya)('photos.remove', {})).toEqual({ photoUrl: null })
    expect(await photoCount()).toBe(0)
    expect((await fetchPhoto(changed.photoUrl)).status).toBe(404)
    expect((await fetchPhoto('/api/photos/../../etc/passwd')).status).toBe(404)
  })

  it('refuses files that aren’t photos, and photos over 10 MB', async () => {
    const maya = await makeUser('Maya')
    const notImage = { code: 'bad_request', message: 'That file isn’t a photo. Use a JPEG, PNG or WebP.' }
    await expect(as(maya)('photos.set', { image: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') })).rejects.toMatchObject(notImage)
    await expect(as(maya)('photos.set', { image: Buffer.from('%PDF-1.4 hello').toString('base64') })).rejects.toMatchObject(notImage)
    await expect(as(maya)('photos.set', { image: 'not base64 at all!' })).rejects.toMatchObject(notImage)
    const gif = (await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } }).gif().toBuffer()).toString('base64')
    await expect(as(maya)('photos.set', { image: gif })).rejects.toMatchObject(notImage)
    await expect(as(maya)('photos.set', { image: Buffer.alloc(10.5 * 1024 * 1024, 1).toString('base64') })).rejects.toMatchObject({ code: 'bad_request', message: 'That photo is too big. Pick one under 10 MB.' })
    expect(await photoCount()).toBe(0)
  })

  it('lets a parent set each kid’s photo, and nobody else', async () => {
    const dave = await makeUser('Dave')
    const mia = await addKid(dave, 'Mia')
    const { photoUrl } = await as(dave)('photos.set', { playerId: mia.id, image: await picture() })
    expect((await as(dave)('family.list', {})).find((p) => p.id === mia.id)).toMatchObject({ photoUrl })
    const other = await makeUser('Other')
    await expect(as(other)('photos.set', { playerId: mia.id, image: await picture() })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(other)('photos.remove', { playerId: mia.id })).rejects.toMatchObject({ code: 'forbidden' })
    await as(dave)('photos.remove', { playerId: mia.id })
    expect((await as(dave)('family.list', {})).find((p) => p.id === mia.id)).toMatchObject({ photoUrl: null })
  })

  it('shows a kid’s photo only to their coach, never to other families, in groups with Show your name on, or in search', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Juniors', audience: 'juniors', capacity: 6, repeatWeekdays: null, levelTiers: ['green_ball'] })
    const [dave, sara] = [await makeUser('Dave Kim'), await makeUser('Sara Lee')]
    const mia = await addKid(dave, 'Mia Kim')
    const leo = await addKid(sara, 'Leo Lee')
    const { photoUrl: kidPhoto } = await as(dave)('photos.set', { playerId: mia.id, image: await picture() })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
    await as(sara)('bookings.create', { sessionId, playerIds: [leo.id] })
    expect(await as(coach)('people.get', { playerId: mia.id })).toMatchObject({ photoUrl: kidPhoto })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(dave)('messages.setShowName', { threadId, show: true })
    const seen = JSON.stringify([
      await as(sara)('messages.read', { threadId }), await as(sara)('messages.members', { threadId }),
      await as(sara)('players.search', { query: 'Kim' }), await as(coach)('players.search', { query: 'Kim' }),
    ])
    expect(seen).not.toContain(kidPhoto)
    await as(coach)('clients.update', { playerId: mia.id, status: 'archived' })
    expect(JSON.stringify(await as(coach)('people.get', { playerId: mia.id }))).not.toContain(kidPhoto)
  })

  it('keeps group members on the generated avatar until they turn on Show your name; coaches and 1:1s see the photo', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 6, repeatWeekdays: null })
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const { photoUrl } = await as(maya)('photos.set', { image: await picture() })
    await as(maya)('account.update', { findVisibility: 'everyone' })
    await as(maya)('bookings.create', { sessionId })
    await as(dana)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(maya)('messages.send', { threadId, body: 'Hi all' })
    const mayaIn = async (who: Actor) => (await as(who)('messages.members', { threadId })).members.find((m) => m.label === 'Maya')
    expect((await as(dana)('messages.read', { threadId })).messages.at(-1)).toMatchObject({ senderPhotoUrl: null })
    expect(JSON.stringify(await as(dana)('messages.members', { threadId }))).not.toContain(photoUrl)
    expect((await as(coach)('messages.read', { threadId })).messages.at(-1)).toMatchObject({ senderName: 'Maya', senderPhotoUrl: photoUrl })
    await as(maya)('messages.setShowName', { threadId, show: true })
    expect((await as(dana)('messages.read', { threadId })).messages.at(-1)).toMatchObject({ senderName: 'Maya', senderPhotoUrl: photoUrl })
    expect(await mayaIn(dana)).toMatchObject({ label: 'Maya', photoUrl })
    expect((await as(dana)('players.search', { query: 'Maya' })).results[0]).toMatchObject({ photoUrl })
    const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
    await as(maya)('messages.send', { threadId: direct, body: 'Hi coach' })
    expect((await as(coach)('messages.read', { threadId: direct })).messages.at(-1)).toMatchObject({ senderPhotoUrl: photoUrl })
  })
})

describe('photos in the Chat list', () => {
  it('shows the other adult’s photo on 1:1 and pair rows, never on group rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 6, repeatWeekdays: null })
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const { photoUrl: mayaPhoto } = await as(maya)('photos.set', { image: await picture() })
    const { photoUrl: coachPhoto } = await as(coach)('photos.set', { image: await picture('blue') })
    const { photoUrl: danaPhoto } = await as(dana)('photos.set', { image: await picture('green') })
    await as(maya)('bookings.create', { sessionId })
    const group = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
    await as(coach)('messages.send', { threadId: group, body: 'Welcome' })
    const direct = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
    await as(maya)('messages.send', { threadId: direct, body: 'Hi coach' })
    const { requestId } = await as(dana)('connections.request', { userId: maya.userId })
    const pair = (await as(maya)('connections.accept', { requestId })).threadId
    await as(dana)('messages.send', { threadId: pair, body: 'Hi Maya' })
    const photos = async (who: Actor) => Object.fromEntries((await as(who)('messages.threads', {})).map((t) => [t.id, t.photoUrl]))
    expect(await photos(maya)).toEqual({ [group]: null, [direct]: coachPhoto, [pair]: danaPhoto })
    expect(await photos(coach)).toEqual({ [group]: null, [direct]: mayaPhoto })
    expect(await photos(dana)).toEqual({ [pair]: mayaPhoto })
  })
})
