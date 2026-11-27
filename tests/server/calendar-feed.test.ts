import { beforeEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const { GET } = await import('@/app/api/calendar/[token]/route')

async function fetchFeed(url: string, ip = '203.0.113.1'): Promise<{ status: number; body: string }> {
  const token = new URL(url).pathname.split('/').pop()!
  const res = await GET(new NextRequest(url, { headers: { 'x-real-ip': ip } }), { params: Promise.resolve({ token }) })
  return { status: res.status, body: await res.text() }
}

const summaries = (ics: string) => [...ics.matchAll(/^SUMMARY:(.*)$/gm)].map((m) => m[1].replace(/\\,/g, ','))

describe('the calendar feed (R4)', () => {
  it('gives each person one stable private link in https, webcal and Google forms', async () => {
    const maya = await makeUser('Maya')
    const a = await as(maya)('calendar.feed', {})
    const b = await as(maya)('calendar.feed', {})
    expect(a.httpsUrl).toBe(b.httpsUrl)
    expect(a.httpsUrl).toMatch(/^http:\/\/localhost:3000\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/)
    expect(a.webcalUrl).toBe(a.httpsUrl.replace(/^http:/, 'webcal:'))
    expect(a.googleUrl).toBe(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(a.webcalUrl)}`)
    expect(a.httpsUrl).not.toContain(maya.userId)
  })

  it('stops the old link working after a reset', async () => {
    const maya = await makeUser('Maya')
    const old = await as(maya)('calendar.feed', {})
    expect((await fetchFeed(old.httpsUrl)).status).toBe(200)
    const fresh = await as(maya)('calendar.resetFeed', {})
    expect(fresh.httpsUrl).not.toBe(old.httpsUrl)
    expect((await fetchFeed(old.httpsUrl)).status).toBe(404)
    expect((await fetchFeed(fresh.httpsUrl)).status).toBe(200)
    expect((await fetchFeed('http://localhost:3000/api/calendar/not-a-token.ics')).status).toBe(404)
  })

  it('shows a coach booked sessions with names (no contact details) and group sessions, but not empty open slots', async () => {
    const coach = await makeProvider()
    const { sessionIds: [slot, emptySlot] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private', slotsPerDay: 2, startTime: '08:00' })
    await makeSeries(coach, { title: 'Group clinic', capacity: 6, startTime: '18:00' })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId: slot })
    const { body } = await fetchFeed((await as(coach)('calendar.feed', {})).httpsUrl)
    expect(summaries(body).sort()).toEqual(['Group clinic', 'Private'])
    expect(body).toContain('Booked: Maya')
    expect(body).not.toMatch(/@example\.com|\+1415/)
    expect(body).not.toContain(emptySlot)
    expect(body).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H')
  })

  it('shows a parent their juniors’ bookings and camp days, and nothing of anyone else’s', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior clinic', audience: 'juniors', capacity: 4 })
    const dave = await makeUser('Dave')
    const kid = await as(dave)('family.addJunior', { displayName: 'Kai', birthDate: '2015-02-02', signatureName: 'Dave', consent: true, level: { tier: 'green_ball' } })
    await as(dave)('bookings.create', { sessionId, playerId: kid.id })
    const camp = await as(coach)('events.create', {
      title: 'Spring Camp', audience: 'juniors', methods: [], capacity: 5,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(11), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 0 }],
    } as never)
    await as(coach)('events.publish', { eventId: camp.event.id })
    await as(dave)('events.register', { eventId: camp.event.id, optionId: camp.options[0].id, playerId: kid.id, photoConsent: true })
    const { body } = await fetchFeed((await as(dave)('calendar.feed', {})).httpsUrl)
    expect(summaries(body)).toEqual(['Junior clinic · Coach Alex', 'Spring Camp', 'Spring Camp'])
    expect(body.match(/DESCRIPTION:Kai/g)).toHaveLength(3)
    const stranger = await makeUser('Stranger')
    expect(summaries((await fetchFeed((await as(stranger)('calendar.feed', {})).httpsUrl)).body)).toEqual([])
    const coachFeed = (await fetchFeed((await as(coach)('calendar.feed', {})).httpsUrl)).body
    expect(coachFeed).toContain('1 signed up')
  })

  it('keeps cancelled items for 7 days marked cancelled, then drops them', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4 })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    const url = (await as(maya)('calendar.feed', {})).httpsUrl
    let { body } = await fetchFeed(url)
    expect(summaries(body)).toEqual(['Cancelled: Clinic · Coach Alex'])
    expect(body).toContain('STATUS:CANCELLED')
    await db.query(`UPDATE bookings SET updated_at = now() - interval '8 days'`)
    await db.query(`UPDATE sessions SET updated_at = now() - interval '8 days'`)
    ;({ body } = await fetchFeed(url))
    expect(summaries(body)).toEqual([])
  })

  it('is removed with the account', async () => {
    const maya = await makeUser('Maya')
    const { httpsUrl } = await as(maya)('calendar.feed', {})
    await as(maya)('account.delete', { confirm: 'DELETE' })
    expect((await fetchFeed(httpsUrl)).status).toBe(404)
  })

  it('limits guessing per IP without a bucket per token, and real feeds per feed (never per IP)', async () => {
    const maya = await makeUser('Maya')
    const { httpsUrl } = await as(maya)('calendar.feed', {})
    const junk = (i: number) => `http://localhost:3000/api/calendar/${'x'.repeat(40)}${String(i).padStart(3, '0')}.ics`
    for (let i = 0; i < 20; i++) expect((await fetchFeed(junk(i), '198.51.100.7')).status).toBe(404)
    expect((await fetchFeed(junk(99), '198.51.100.7')).status).toBe(429)
    expect((await fetchFeed(httpsUrl, '198.51.100.7')).status).toBe(200)
    expect((await fetchFeed(httpsUrl, '192.0.2.50')).status).toBe(200)
    const keys = (await db.query<{ key: string }>(`SELECT key FROM rate_limits WHERE key LIKE 'calendar%' ORDER BY key`)).map((r) => r.key)
    expect(keys).toEqual([`calendar-miss:198.51.100.7`, `calendar:${maya.userId}`])
    await db.query(`UPDATE rate_limits SET count = 120 WHERE key = $1`, [`calendar:${maya.userId}`])
    expect((await fetchFeed(httpsUrl, '192.0.2.51')).status).toBe(429)
  })
})
