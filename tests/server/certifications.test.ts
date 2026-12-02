import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { enqueueCertificationReminders, MAX_CERTIFICATIONS } from '@/server/modules/providers/certifications'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const slugOf = async (providerId: string) =>
  (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [providerId]))[0].slug

const reminders = async (userId: string) =>
  db.query<{ kind: string; body: string; link: string }>(`SELECT kind, body, link FROM notifications WHERE user_id = $1 AND kind = 'certification.expiring'`, [userId])

describe('certifications', () => {
  it('lets a provider add, edit, list and delete their own', async () => {
    const coach = await makeProvider()
    const saved = await as(coach)('certifications.save', { name: 'USPTA', level: 'Elite', yearEarned: 2019, proofUrl: 'https://example.com/p' })
    expect(saved).toMatchObject({ name: 'USPTA', level: 'Elite', yearEarned: 2019, expiresOn: null, proofUrl: 'https://example.com/p', expired: false })
    const edited = await as(coach)('certifications.save', { id: saved.id, name: 'USPTA', level: null, yearEarned: 2018, expiresOn: daysFromToday(400), proofUrl: '' })
    expect(edited).toMatchObject({ id: saved.id, level: null, yearEarned: 2018, proofUrl: null, expiresOn: daysFromToday(400) })
    expect(await as(coach)('certifications.list', {})).toHaveLength(1)
    expect(await as(coach)('certifications.delete', { id: saved.id })).toEqual({ deleted: true })
    expect(await as(coach)('certifications.list', {})).toEqual([])
  })

  it('is for providers only, and never touches another coach’s', async () => {
    const coach = await makeProvider()
    const other = await makeProvider('Coach Bo')
    const player = await makeUser()
    await expect(as(player)('certifications.list', {})).rejects.toMatchObject({ code: 'forbidden' })
    const saved = await as(coach)('certifications.save', { name: 'PTR', yearEarned: 2020 })
    await expect(as(other)('certifications.save', { id: saved.id, name: 'Mine now', yearEarned: 2020 })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(other)('certifications.delete', { id: saved.id })).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(other)('certifications.list', {})).toEqual([])
  })

  it('works for hitters too (any provider)', async () => {
    const hitter = await makeProvider('Hitter Sam', { coaching: false, hitting: true })
    await expect(as(hitter)('certifications.save', { name: 'ITF', yearEarned: 2022 })).resolves.toMatchObject({ name: 'ITF' })
  })

  it('validates links, years and expiry', async () => {
    const coach = await makeProvider()
    await expect(as(coach)('certifications.save', { name: 'PTR', yearEarned: 2020, proofUrl: 'http://example.com' })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('certifications.save', { name: 'PTR', yearEarned: 1900 })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('certifications.save', { name: 'PTR', yearEarned: new Date().getUTCFullYear() + 5 })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('certifications.save', { name: 'PTR', yearEarned: 2020, expiresOn: '2019-06-01' })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(coach)('certifications.save', { name: '  ', yearEarned: 2020 })).rejects.toMatchObject({ code: 'bad_request' })
  })

  it(`allows at most ${MAX_CERTIFICATIONS}`, async () => {
    const coach = await makeProvider()
    for (let i = 0; i < MAX_CERTIFICATIONS; i++) await as(coach)('certifications.save', { name: `Cert ${i}`, yearEarned: 2020 })
    await expect(as(coach)('certifications.save', { name: 'One more', yearEarned: 2020 })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('shows current ones on the public page and hides expired ones', async () => {
    const coach = await makeProvider()
    await as(coach)('certifications.save', { name: 'USPTA', level: 'Elite', yearEarned: 2019, expiresOn: daysFromToday(100) })
    await as(coach)('certifications.save', { name: 'PTR', yearEarned: 2010, expiresOn: daysFromToday(-1) })
    const mine = await as(coach)('certifications.list', {})
    expect(mine.find((c) => c.name === 'PTR')?.expired).toBe(true)
    const slug = await slugOf(coach.providerId)
    const profile = (await as(null)('find.page', { slug })).provider
    expect(profile.certifications).toEqual([{ name: 'USPTA', level: 'Elite', yearEarned: 2019, expiresOn: daysFromToday(100), proofUrl: null }])
    const page = await as(null)('schedule.public', { slug })
    expect(page.provider.certifications).toHaveLength(1)
  })

  it('reminds once within 30 days of expiry, and again after the date changes', async () => {
    const coach = await makeProvider()
    const soon = await as(coach)('certifications.save', { name: 'USPTA', yearEarned: 2019, expiresOn: daysFromToday(20) })
    await as(coach)('certifications.save', { name: 'PTR', yearEarned: 2019, expiresOn: daysFromToday(31) })
    await as(coach)('certifications.save', { name: 'ITF', yearEarned: 2019, expiresOn: daysFromToday(-2) })
    await enqueueCertificationReminders(db)
    await enqueueCertificationReminders(db)
    let sent = await reminders(coach.userId)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ link: '/settings/business' })
    expect(sent[0].body).toContain('USPTA expires in 20 days')
    expect(sent[0].body).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    await as(coach)('certifications.save', { id: soon.id, name: 'USPTA', yearEarned: 2019, expiresOn: daysFromToday(25) })
    await enqueueCertificationReminders(db)
    sent = await reminders(coach.userId)
    expect(sent).toHaveLength(2)
  })

  it('stops reminding once the certification is deleted', async () => {
    const coach = await makeProvider()
    const c = await as(coach)('certifications.save', { name: 'USPTA', yearEarned: 2019, expiresOn: daysFromToday(10) })
    await as(coach)('certifications.delete', { id: c.id })
    await enqueueCertificationReminders(db)
    expect(await reminders(coach.userId)).toHaveLength(0)
  })

  it('is deleted with the account', async () => {
    const coach = await makeProvider()
    await as(coach)('certifications.save', { name: 'USPTA', yearEarned: 2019 })
    await as(coach)('account.delete', { confirm: 'DELETE' })
    expect(await db.query(`SELECT 1 FROM provider_certifications`)).toHaveLength(0)
  })
})
