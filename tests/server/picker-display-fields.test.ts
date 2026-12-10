import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const year11 = `${new Date().getUTCFullYear() - 11}-04-01`

describe('picker display fields', () => {
  it('serves area, ntrp and roleLabel on clients, contacts and group people', async () => {
    const coach = await makeProvider('Coach Alex')
    await verifySafety(coach)
    await db.query(`UPDATE providers SET home_area = 'Fremont' WHERE id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    await db.query(`UPDATE users SET city = 'Palo Alto' WHERE id = $1`, [maya.userId])
    const parent = await makeUser('Dave Kim')
    await db.query(`UPDATE users SET city = 'Mountain View' WHERE id = $1`, [parent.userId])
    const kid = await as(parent)('family.addJunior', { displayName: 'Noah Kim', birthDate: year11, guardianConsent: true, level: { tier: 'green_ball' } })
    const { sessionIds: [sessionId] } = await makeSeries(coach)
    await as(maya)('bookings.create', { sessionId })
    const { sessionIds: [juniorId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', startDate: inDays(3) })
    await as(parent)('bookings.create', { sessionId: juniorId, playerIds: [kid!.id] })
    await db.query(`UPDATE players SET ntrp = 3.5 WHERE user_id = $1`, [maya.userId])
    await db.query(`UPDATE players SET ntrp = 2.5 WHERE id = $1`, [kid!.id])

    const clients = await as(coach)('clients.list', {}) as unknown as { playerName: string; area: string | null; ntrp: string | null; roleLabel: string }[]
    const byName = Object.fromEntries(clients.map((c) => [c.playerName, c]))
    expect(byName['Maya Chen']).toMatchObject({ area: 'Palo Alto', ntrp: 'NTRP 3.5', roleLabel: 'Player' })
    expect(byName['Noah Kim']).toMatchObject({ area: 'Mountain View', ntrp: 'NTRP 2.5', roleLabel: 'Student' })

    const contacts = await as(maya)('messages.contacts', {}) as unknown as { coaches: { label: string; area: string | null; ntrp: string | null; roleLabel: string }[] }
    const alex = contacts.coaches.find((c) => c.label === 'Coach Alex')!
    expect(alex).toMatchObject({ area: 'Fremont', ntrp: null, roleLabel: 'Coach' })

    const dana = await makeUser('Dana Cruz')
    await db.query(`UPDATE users SET city = 'Oakland' WHERE id = $1`, [dana.userId])
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    await as(dana)('connections.accept', { requestId })
    const mine = await as(maya)('messages.contacts', {}) as unknown as { others: { label: string; area: string | null; ntrp: string | null; roleLabel: string }[] }
    expect(mine.others.find((c) => c.label === 'Dana Cruz')).toMatchObject({ area: 'Oakland', ntrp: 'Intermediate', roleLabel: 'Player' })
    const group = await as(maya)('messages.newGroupPeople', {}) as unknown as { people: { name: string; area: string | null; roleLabel: string }[] }
    expect(group.people.find((p) => p.name === 'Dana Cruz')).toMatchObject({ area: 'Oakland', roleLabel: 'Player' })
  })

  it('seeds Sam\u2019s bio and courts for the hitter page', async () => {
    const { seed } = await import('../../scripts/seed-data')
    const { seedSamBioCourts } = await import('../../scripts/calendar-fixture')
    expect(await seed()).toBe(true)
    await seedSamBioCourts()
    const [sam] = await db.query<{ about: string | null }>(`SELECT about_me AS about FROM users WHERE email = 'sam@demo.vamoverse.app'`)
    expect(sam.about).toBe('Paid hitting partner in Fremont. UTR 10.5 singles. Bring your rally shoes.')
    const courts = await db.query<{ name: string }>(
      `SELECT name FROM courts WHERE provider_id = (SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE email = 'sam@demo.vamoverse.app')) AND active ORDER BY name`)
    expect(courts.map((c) => c.name).sort()).toEqual(['Central Park Courts', 'Fremont Tennis Center'])
  })

  it('keeps city, ratingText and roleLabel on players.search', async () => {
    const coach = await makeProvider('Coach Alex')
    await db.query(`UPDATE providers SET home_area = 'Fremont' WHERE id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    const found = await as(maya)('players.search', { query: 'Alex' }) as unknown as { results: { name: string; city: string | null; ratingText: string | null; roleLabel: string }[] }
    const alex = found.results.find((r) => r.name === 'Coach Alex')!
    expect(alex).toMatchObject({ city: 'Fremont', roleLabel: 'Coach' })
    expect('ratingText' in alex).toBe(true)
  })
})
