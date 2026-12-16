import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'

beforeEach(resetDb)

async function clinic(visibility?: string) {
  const coach = await makeProvider('Gap Coach')
  const { offering, sessionIds } = await makeSeries(coach, {
    title: 'Doubles Clinic', repeatWeekdays: [2, 4], methods: [], priceCents: 0, startTime: '18:00',
    ...(visibility ? { visibility } : {}),
  })
  return { coach, offering: offering as { id: string }, sessionIds: sessionIds as string[] }
}

describe('78-2 gaps: per-date subtitle (build 78-2)', () => {
  it('a per-date chat subtitles its own start time and that date’s players, not the series roll-up', async () => {
    const { coach, offering, sessionIds } = await clinic()
    const [s1, s2] = sessionIds
    const a = await makeUser('Sub Fan A')
    const b = await makeUser('Sub Fan B')
    const c = await makeUser('Sub Fan C')
    await as(a)('bookings.create', { sessionId: s1 })
    await as(b)('bookings.create', { sessionId: s1 })
    await as(c)('bookings.create', { sessionId: s2 })
    const opened = (await as(coach)('messages.start', { sessionId: s1 })) as { threadId: string }
    const rows = (await as(coach)('messages.threads', {})) as { id: string; subtitle: string | null }[]
    expect(rows.find((t) => t.id === opened.threadId)?.subtitle).toBe('6 PM · 2 players')
    void offering
  })
})

describe('78-2 gaps: player-facing series route (build 78-2)', () => {
  it('a guest sees a public series and its sessions at series.view', async () => {
    const { offering, sessionIds } = await clinic()
    const view = (await as(null)('series.view', { offeringId: offering.id })) as {
      series: { title: string; providerName: string; providerSlug: string }; sessions: { id: string; mine: string | null }[]; signedOutNote: string | null
    }
    expect(view.series.title).toBe('Doubles Clinic')
    expect(view.series.providerName).toBe('Gap Coach')
    expect(view.sessions.map((s) => s.id)).toEqual(sessionIds)
    expect(view.sessions.every((s) => s.mine === null)).toBe(true)
    expect(view.signedOutNote).not.toBeNull()
  })

  it('a signed-in booker sees their mine state per session', async () => {
    const { offering, sessionIds } = await clinic()
    const a = await makeUser('Mine Fan')
    await as(a)('bookings.create', { sessionId: sessionIds[0] })
    const view = (await as(a)('series.view', { offeringId: offering.id })) as { sessions: { id: string; mine: string | null }[] }
    expect(view.sessions.find((s) => s.id === sessionIds[0])?.mine).toBe('booked')
    expect(view.sessions.find((s) => s.id === sessionIds[1])?.mine).toBeNull()
  })

  it('clients and invite visibility gate like one session', async () => {
    const clientsOnly = await clinic('clients')
    const stranger = await makeUser('Stranger Fan')
    await expect(as(stranger)('series.view', { offeringId: clientsOnly.offering.id })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(null)('series.view', { offeringId: clientsOnly.offering.id })).rejects.toMatchObject({ code: 'forbidden' })
    const invited = await clinic('invite')
    await expect(as(stranger)('series.view', { offeringId: invited.offering.id })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(invited.coach)('series.view', { offeringId: invited.offering.id })).resolves.toMatchObject({ series: { title: 'Doubles Clinic' } })
  })

  it('unknown series 404s', async () => {
    await expect(as(null)('series.view', { offeringId: 'off_missing' })).rejects.toMatchObject({ code: 'not_found' })
  })
})
