import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

async function camp(c: ProviderActor) {
  await connectPayouts(c)
  await verifySafety(c)
  const detail = await as(c)('events.create', {
    title: 'Winter Camp', audience: 'all', methods: ['card'], capacity: 20,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Full camp', priceCents: 15000 }],
  } as never)
  await as(c)('events.publish', { eventId: detail.event.id })
  return detail.event.id as string
}

const slugOf = async (c: ProviderActor) =>
  (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId]))[0].slug

describe('My page hidden events', () => {
  it('hides a camp from schedule.public and reports it in mypage.get, then unhides', async () => {
    const c = await makeProvider()
    const eventId = await camp(c)
    const slug = await slugOf(c)
    expect(((await as(null)('schedule.public', { slug })) as unknown as { events: unknown[] }).events).toHaveLength(1)
    const hid = await as(c)('mypage.update', { hideEventId: eventId })
    expect((hid as unknown as { hiddenEventIds: string[] }).hiddenEventIds).toEqual([eventId])
    expect(((await as(null)('schedule.public', { slug })) as unknown as { events: unknown[] }).events).toHaveLength(0)
    const unhid = await as(c)('mypage.update', { unhideEventId: eventId })
    expect((unhid as unknown as { hiddenEventIds: string[] }).hiddenEventIds).toEqual([])
    expect(((await as(null)('schedule.public', { slug })) as unknown as { events: unknown[] }).events).toHaveLength(1)
  })

  it('refuses to hide another coach’s camp or an unknown id', async () => {
    const c = await makeProvider()
    const eventId = await camp(c)
    const other = await makeProvider('Coach Blake')
    await expect(as(other)('mypage.update', { hideEventId: eventId })).rejects.toThrow(/Event/)
    await expect(as(c)('mypage.update', { hideEventId: 'evt_missing' })).rejects.toThrow(/Event/)
  })
})
