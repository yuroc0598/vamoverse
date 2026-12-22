import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function directChat() {
  const coach = await makeProvider('Alex Rivera')
  await makeSeries(coach)
  const dave = await makeUser('Dave Kim')
  await as(dave)('clients.join', { code: await inviteCode(coach) })
  const { threadId } = await as(dave)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
  return { coach, dave, threadId }
}

const read = (who: unknown, threadId: string) =>
  (as(who as never)('messages.read', { threadId }) as unknown as Promise<{ messages: unknown }>).then((r) => r.messages as unknown as {
    id: string; kind: string; body: string; location: { lat: number; lng: number; label: string | null } | null;
    contact: { playerId: string | null; providerId: string | null; name: string; slug: string | null; username: string | null; viewHref: string | null } | null;
  }[])

describe('79-7 message kinds: location + contact', () => {
  it('location send stores the pin and reads it back', async () => {
    const { dave, threadId } = await directChat()
    const sent = await as(dave)('messages.send', { threadId, location: { lat: 37.7749, lng: -122.4194, label: 'Golden Gate Park' } }) as unknown as { kind: string; body: string; location: object }
    expect(sent.kind).toBe('location')
    expect(sent.body).toBe('Golden Gate Park')
    expect(sent.location).toMatchObject({ lat: 37.7749, lng: -122.4194, label: 'Golden Gate Park' })
    const back = (await read(dave, threadId)).find((m) => m.kind === 'location')!
    expect(back.kind).toBe('location')
    expect(back.location).toMatchObject({ lat: 37.7749, lng: -122.4194, label: 'Golden Gate Park' })
  })

  it('location without a label gets a default body', async () => {
    const { dave, threadId } = await directChat()
    const sent = await as(dave)('messages.send', { threadId, location: { lat: 37, lng: -122 } }) as unknown as { body: string; location: { label: null } }
    expect(sent.body).toBe('Shared location')
    expect(sent.location!.label).toBeNull()
  })

  it('bad coordinates are refused', async () => {
    const { dave, threadId } = await directChat()
    await expect(as(dave)('messages.send', { threadId, location: { lat: 91, lng: 0 } })).rejects.toMatchObject({ details: { reason: 'location_invalid' } })
  })

  it('provider contact carries the slug and the public page link', async () => {
    const { coach, dave, threadId } = await directChat()
    const sent = await as(dave)('messages.send', { threadId, contact: { providerId: coach.providerId } }) as unknown as { kind: string; body: string; contact: { providerId: string; slug: string; viewHref: string } }
    expect(sent.kind).toBe('contact')
    expect(sent.body).toBe('Alex Rivera')
    expect(sent.contact.providerId).toBe(coach.providerId)
    expect(sent.contact.slug).toBeTruthy()
    expect(sent.contact.viewHref).toBe(`/p/${sent.contact.slug}`)
    const back = (await read(dave, threadId)).find((m) => m.kind === 'contact')!
    expect(back.contact).toMatchObject({ providerId: coach.providerId, name: 'Alex Rivera', viewHref: `/p/${sent.contact.slug}` })
  })

  it('adult player contact links to their page for their coach and nowhere for others', async () => {
    const { coach, dave, threadId } = await directChat()
    const sam = await makeUser('Sam Lee')
    await as(sam)('clients.join', { code: await inviteCode(coach) })
    const samPlayer = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [(sam as unknown as { userId: string }).userId]))[0].id
    await as(dave)('messages.send', { threadId, contact: { playerId: samPlayer } })
    const coachView = (await read(coach, threadId)).find((m) => m.kind === 'contact')!
    expect(coachView.contact).toMatchObject({ playerId: samPlayer, name: 'Sam Lee', viewHref: `/people/${samPlayer}` })
    expect(coachView.contact!.username).toBeTruthy()
    const daveView = (await read(dave, threadId)).find((m) => m.kind === 'contact')!
    expect(daveView.contact).toMatchObject({ playerId: samPlayer, name: 'Sam Lee', viewHref: null })
  })

  it('junior contacts are refused server-side', async () => {
    const { dave, threadId } = await directChat()
    const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    await expect(as(dave)('messages.send', { threadId, contact: { playerId: kid } })).rejects.toMatchObject({ details: { reason: 'contact_junior' } })
  })

  it('contact takes exactly one id', async () => {
    const { coach, dave, threadId } = await directChat()
    await expect(as(dave)('messages.send', { threadId, contact: { providerId: coach.providerId, playerId: 'x' } })).rejects.toMatchObject({ details: { reason: 'contact_invalid' } })
    await expect(as(dave)('messages.send', { threadId, contact: {} })).rejects.toMatchObject({ details: { reason: 'contact_invalid' } })
  })
})
