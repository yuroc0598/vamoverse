import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { getPlayer } from '@/server/modules/users/players'
import { resetDb } from '../helpers/db'
import { makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const thisYear = new Date().getFullYear()

describe('guardian juniors: year-only birth plus optional level (frame 201)', () => {
  it('accepts the new shape { name, birthYear, guardianConsent } with no level', async () => {
    const dad = await makeUser('Dan')
    const kid = await as(dad)('family.addJunior', { name: 'Leo Cruz', birthYear: thisYear - 11, guardianConsent: true })
    expect(kid).toMatchObject({ guardianUserId: dad.userId, userId: null, displayName: 'Leo Cruz', birthDate: null, birthYear: thisYear - 11 })
    const row = (await db.query<{ birth_date: string | null; birth_year: number | null }>(
      `SELECT birth_date, birth_year FROM players WHERE id = $1`, [kid.id]))[0]
    expect(row).toEqual({ birth_date: null, birth_year: thisYear - 11 })
  })

  it('keeps the old shape { displayName, birthDate, level } working with dates stored', async () => {
    const dad = await makeUser('Dan')
    const kid = await as(dad)('family.addJunior', {
      displayName: 'Mia Cruz', birthDate: `${thisYear - 12}-03-03`, guardianConsent: true, level: { tier: 'green_ball' },
    })
    expect(kid).toMatchObject({ displayName: 'Mia Cruz', birthDate: `${thisYear - 12}-03-03`, birthYear: null, tier: 'green_ball' })
    const row = (await db.query<{ birth_date: string | null }>(`SELECT birth_date FROM players WHERE id = $1`, [kid.id]))[0]
    expect(row.birth_date).toBe(`${thisYear - 12}-03-03`)
  })

  it('defaults a missing level to Not set (no ratings, no tier)', async () => {
    const dad = await makeUser('Dan')
    const kid = await as(dad)('family.addJunior', { name: 'No Level', birthYear: thisYear - 10, guardianConsent: true })
    const stored = (await getPlayer(db, kid.id))!
    expect({ utrSingles: stored.utrSingles, utrDoubles: stored.utrDoubles, ntrp: stored.ntrp, wtn: stored.wtn, utrProfileId: stored.utrProfileId, tier: stored.tier }).toEqual({
      utrSingles: null, utrDoubles: null, ntrp: null, wtn: null, utrProfileId: null, tier: null,
    })
    const listed = await as(dad)('family.list', {})
    expect(listed.find((p) => p.id === kid.id)?.needsRatingOrTier).toBe(true)
  })

  it('treats a year-only birth as Dec 31 (youngest possible age) at the boundaries', async () => {
    const dad = await makeUser('Dan')
    const edge = await as(dad)('family.addJunior', { name: 'Edge', birthYear: thisYear - 18, guardianConsent: true })
    expect(edge.displayName).toBe('Edge')
    await expect(as(dad)('family.addJunior', { name: 'Adult', birthYear: thisYear - 19, guardianConsent: true }))
      .rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(dad)('family.addJunior', { name: 'Future', birthYear: thisYear + 1, guardianConsent: true }))
      .rejects.toThrow()
  })

  it('still requires exactly one of birthDate/birthYear, a name, and literal consent', async () => {
    const dad = await makeUser('Dan')
    await expect(as(dad)('family.addJunior', { name: 'No Birth', guardianConsent: true })).rejects.toThrow()
    await expect(as(dad)('family.addJunior', { name: 'Both', birthDate: `${thisYear - 10}-01-01`, birthYear: thisYear - 10, guardianConsent: true })).rejects.toThrow()
    await expect(as(dad)('family.addJunior', { birthYear: thisYear - 10, guardianConsent: true })).rejects.toThrow()
    await expect(as(dad)('family.addJunior', { name: 'No Consent', birthYear: thisYear - 10, guardianConsent: false } as never)).rejects.toThrow()
  })
})
