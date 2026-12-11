import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const year11 = `${new Date().getUTCFullYear() - 11}-04-01`

describe('picker display fields', () => {
  it('serves numeric area/ntrp/utr/roleLabel on clients, contacts and group people', async () => {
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

    const clients = await as(coach)('clients.list', {}) as unknown as { playerName: string; area: string | null; ntrp: number | null; utr: number | null; roleLabel: string; familyKids: string[] }[]
    const byName = Object.fromEntries(clients.map((c) => [c.playerName, c]))
    expect(byName['Maya Chen']).toMatchObject({ area: 'Palo Alto', ntrp: 3.5, utr: null, roleLabel: 'Player', familyKids: [] })
    expect(byName['Noah Kim']).toMatchObject({ area: 'Mountain View', ntrp: 2.5, utr: null, roleLabel: 'Student', familyKids: ['Noah Kim'] })

    const contacts = await as(maya)('messages.contacts', {}) as unknown as { coaches: { label: string; area: string | null; ntrp: number | null; utr: number | null; roleLabel: string }[] }
    const alex = contacts.coaches.find((c) => c.label === 'Coach Alex')!
    expect(alex).toMatchObject({ area: 'Fremont', ntrp: null, utr: null, roleLabel: 'Coach' })

    const dana = await makeUser('Dana Cruz')
    await db.query(`UPDATE users SET city = 'Oakland' WHERE id = $1`, [dana.userId])
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    await as(dana)('connections.accept', { requestId })
    const mine = await as(maya)('messages.contacts', {}) as unknown as { others: { label: string; area: string | null; ntrp: number | null; utr: number | null; roleLabel: string | null }[] }
    expect(mine.others.find((c) => c.label === 'Dana Cruz')).toMatchObject({ area: 'Oakland', ntrp: null, utr: null, roleLabel: 'Player' })
    const group = await as(maya)('messages.newGroupPeople', {}) as unknown as { people: { name: string; area: string | null; roleLabel: string | null }[] }
    expect(group.people.find((p) => p.name === 'Dana Cruz')).toMatchObject({ area: 'Oakland', roleLabel: 'Player' })
  })

  it('serves numeric utr for UTR-rated people', async () => {
    const coach = await makeProvider('Coach Alex')
    const pro = await makeUser('Uta Pro')
    await db.query(`UPDATE players SET utr_singles = 10.1, ntrp = NULL WHERE user_id = $1`, [pro.userId])
    const { sessionIds: [sessionId] } = await makeSeries(coach)
    await as(pro)('bookings.create', { sessionId })
    const clients = await as(coach)('clients.list', {}) as unknown as { playerName: string; ntrp: number | null; utr: number | null }[]
    expect(clients.find((c) => c.playerName === 'Uta Pro')).toMatchObject({ ntrp: null, utr: 10.1 })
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

  it('keeps city, ratingText and roleLabel on players.search plus picker numbers', async () => {
    const coach = await makeProvider('Coach Alex')
    await db.query(`UPDATE providers SET home_area = 'Fremont' WHERE id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    const found = await as(maya)('players.search', { query: 'Alex' }) as unknown as { results: { name: string; city: string | null; area: string | null; ntrp: number | null; utr: number | null; pickerRole: string | null; ratingText: string | null; roleLabel: string }[] }
    const alex = found.results.find((r) => r.name === 'Coach Alex')!
    expect(alex).toMatchObject({ city: 'Fremont', area: 'Fremont', roleLabel: 'Coach', pickerRole: null })
    expect('ratingText' in alex).toBe(true)
  })
})
