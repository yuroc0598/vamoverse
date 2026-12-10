import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const slugOf = async (coach: ProviderActor) => (await as(coach)('provider.settings', {})).slug as string

describe('My page visibility', () => {
  it('defaults to shown with nothing hidden, and provider.settings carries the flags', async () => {
    const coach = await makeProvider()
    const page = await as(coach)('mypage.get', {})
    expect(page.showCredentials).toBe(true)
    expect(page.showUpcoming).toBe(true)
    expect(page.hiddenSessionIds).toEqual([])
    const settings = await as(coach)('provider.settings', {})
    expect(settings.showCredentials).toBe(true)
    expect(settings.showUpcoming).toBe(true)
  })

  it('toggles each section independently and leaves the other alone', async () => {
    const coach = await makeProvider()
    await as(coach)('mypage.update', { showCredentials: false })
    let page = await as(coach)('mypage.get', {})
    expect(page.showCredentials).toBe(false)
    expect(page.showUpcoming).toBe(true)
    await as(coach)('mypage.update', { showUpcoming: false })
    page = await as(coach)('mypage.get', {})
    expect(page.showCredentials).toBe(false)
    expect(page.showUpcoming).toBe(false)
    await as(coach)('mypage.update', { showCredentials: true, showUpcoming: true })
    page = await as(coach)('mypage.get', {})
    expect(page.showCredentials).toBe(true)
    expect(page.showUpcoming).toBe(true)
  })

  it('hides one upcoming session from the page, shows it again on unhide, and refuses other coaches’ sessions', async () => {
    const coach = await makeProvider()
    const other = await makeProvider('Coach Sam')
    const { sessionIds } = await makeSeries(coach, {})
    const target = sessionIds[0]
    expect((await as(coach)('mypage.get', {})).upcoming.find((s) => s.id === target)?.hidden).toBe(false)
    await as(coach)('mypage.update', { hideSessionId: target })
    let page = await as(coach)('mypage.get', {})
    expect(page.hiddenSessionIds).toEqual([target])
    expect(page.upcoming.find((s) => s.id === target)?.hidden).toBe(true)
    await as(coach)('mypage.update', { hideSessionId: target })
    expect((await as(coach)('mypage.get', {})).hiddenSessionIds).toEqual([target])
    await as(coach)('mypage.update', { unhideSessionId: target })
    page = await as(coach)('mypage.get', {})
    expect(page.hiddenSessionIds).toEqual([])
    expect(page.upcoming.find((s) => s.id === target)?.hidden).toBe(false)
    await expect(as(other)('mypage.update', { hideSessionId: target })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('mypage.update', { hideSessionId: 'ses_missing' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('never lists past sessions in the upcoming list', async () => {
    const coach = await makeProvider()
    const first = await makeSeries(coach, {})
    await makeSeries(coach, {})
    const past = first.sessionIds[0]
    await db.query(`UPDATE sessions SET starts_at = now() - make_interval(days => 2), ends_at = now() - make_interval(days => 2) + make_interval(hours => 1) WHERE id = $1`, [past])
    const page = await as(coach)('mypage.get', {})
    expect(page.upcoming.length).toBeGreaterThan(0)
    expect(page.upcoming.map((s) => s.id)).not.toContain(past)
    for (const s of page.upcoming) expect(new Date(s.startsAt).getTime()).toBeGreaterThan(Date.now() - 60_000)
  })

  it('applies the flags on the public page: hidden sessions drop out, toggles gate their sections, defaults change nothing', async () => {
    const coach = await makeProvider()
    const slug = await slugOf(coach)
    await makeSeries(coach, {})
    await as(coach)('certifications.save', { name: 'USPTA Elite', yearEarned: 2020 })
    const before = await as(null)('schedule.public', { slug })
    expect(before.sessions.length).toBeGreaterThan(0)
    expect(before.provider.certifications.length).toBe(1)
    const first = before.sessions[0].id as string
    await as(coach)('mypage.update', { hideSessionId: first })
    const hidden = await as(null)('schedule.public', { slug })
    expect(hidden.sessions.map((s: { id: string }) => s.id)).not.toContain(first)
    expect(hidden.sessions.length).toBe(before.sessions.length - 1)
    await as(coach)('mypage.update', { showUpcoming: false })
    expect((await as(null)('schedule.public', { slug })).sessions).toEqual([])
    await as(coach)('mypage.update', { showUpcoming: true, showCredentials: false })
    const gated = await as(null)('schedule.public', { slug })
    expect(gated.provider.certifications).toEqual([])
    expect(gated.sessions.length).toBe(before.sessions.length - 1)
    await as(coach)('mypage.update', { showCredentials: true })
    const restored = await as(null)('schedule.public', { slug })
    expect(restored.provider.certifications.length).toBe(1)
    expect(restored.sessions.length).toBe(before.sessions.length - 1)
  })
})
