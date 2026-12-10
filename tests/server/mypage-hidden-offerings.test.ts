import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('mypage hidden offerings', () => {
  it('hides a series from mypage upcoming and reports it, then unhides', async () => {
    const c = await makeProvider()
    const { offering } = await makeSeries(c, { title: 'Evening Clinic', visibility: 'public' })
    const before = await as(c)('mypage.get', {}) as unknown as { upcoming: { offeringId: string }[]; hiddenOfferingIds: string[] }
    expect(before.upcoming.map((u) => u.offeringId)).toContain(offering.id)
    const hid = await as(c)('mypage.update', { hideOfferingId: offering.id })
    expect((hid as unknown as { hiddenOfferingIds: string[] }).hiddenOfferingIds).toEqual([offering.id])
    const during = await as(c)('mypage.get', {}) as unknown as { upcoming: { offeringId: string }[] }
    expect(during.upcoming.map((u) => u.offeringId)).not.toContain(offering.id)
    const unhid = await as(c)('mypage.update', { unhideOfferingId: offering.id })
    expect((unhid as unknown as { hiddenOfferingIds: string[] }).hiddenOfferingIds).toEqual([])
    const after = await as(c)('mypage.get', {}) as unknown as { upcoming: { offeringId: string }[] }
    expect(after.upcoming.map((u) => u.offeringId)).toContain(offering.id)
  })

  it('refuses another coach’s offering or an unknown id', async () => {
    const c = await makeProvider()
    const { offering } = await makeSeries(c)
    const other = await makeProvider('Coach Blake')
    await expect(as(other)('mypage.update', { hideOfferingId: offering.id })).rejects.toThrow(/Offering/)
    await expect(as(c)('mypage.update', { hideOfferingId: 'off_missing' })).rejects.toThrow(/Offering/)
  })

  it('seeds Dave’s guardian bio in rich states', async () => {
    const { seed } = await import('../../scripts/seed-data')
    const { seedDaveBio } = await import('../../scripts/calendar-fixture')
    expect(await seed()).toBe(true)
    await seedDaveBio()
    const [dave] = await db.query<{ about: string | null }>(`SELECT about_me AS about FROM users WHERE email = 'dave@demo.vamoverse.app'`)
    expect(dave.about).toBe('Parent of Noah and Leo. I manage their tennis from here.')
  })
})
