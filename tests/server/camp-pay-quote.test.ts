import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { simulate } from '@/server/modules/payments/simulator'
import { appUrl } from '@/server/config'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

async function camp() {
  const c = await makeProvider()
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const detail = await as(c)('events.create', {
    title: 'Junior Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
  } as never)
  await as(c)('events.publish', { eventId: detail.event.id })
  const optionId = (await as(c)('events.get', { eventId: detail.event.id })).options[0].id
  return { c, eventId: detail.event.id, optionId }
}

async function junior(parentName: string, kidName: string) {
  const parent = await makeUser(parentName)
  const kid = await as(parent)('family.addJunior', {
    displayName: kidName, birthDate: `${new Date().getUTCFullYear() - 11}-04-01`, guardianConsent: true, level: { tier: 'green_ball' },
  })
  return { parent, kid }
}

describe('camp Pay sheet quote and pay (204, pack-pay shape)', () => {
  it('quotes per-option totals with card fee, handles and a suggested method', async () => {
    const { eventId, optionId } = await camp()
    const { parent, kid } = await junior('Dan Parent', 'Leo Kim')
    const quote = await as(parent)('events.quote', { eventId, optionId, playerIds: [kid.id] })
    expect(quote.event).toMatchObject({ id: eventId, title: 'Junior Camp' })
    expect(quote.option).toMatchObject({ id: optionId, priceCents: 27000 })
    expect(quote.playerCount).toBe(1)
    const methods = quote.payOptions.map((o: { method: string }) => o.method).sort()
    expect(methods).toEqual(['card', 'venmo'])
    const card = quote.payOptions.find((o: { method: string }) => o.method === 'card')!
    expect(card.priceCents).toBe(27000)
    expect(card.processingFeeCents).toBeGreaterThan(0)
    expect(card.totalCents).toBe(27000 + card.processingFeeCents)
    expect(quote.payOptions.find((o: { method: string }) => o.method === 'venmo')).toMatchObject({ priceCents: 27000, processingFeeCents: 0, totalCents: 27000 })
    expect(quote.payHow.venmoHandle).toBe('alex-rivera-tennis')
    expect(typeof quote.suggestedMethod === 'string' || quote.suggestedMethod === null).toBe(true)
  })

  it('prices two players as one total with one card fee', async () => {
    const { eventId, optionId } = await camp()
    const parent = await makeUser('Ann Parent')
    const year = new Date().getUTCFullYear() - 11
    const kid1 = await as(parent)('family.addJunior', { displayName: 'Ava Kim', birthDate: `${year}-04-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    const kid2 = await as(parent)('family.addJunior', { displayName: 'Ben Kim', birthDate: `${year}-06-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    const quote = await as(parent)('events.quote', { eventId, optionId, playerIds: [kid1.id, kid2.id] })
    expect(quote.playerCount).toBe(2)
    const card = quote.payOptions.find((o: { method: string }) => o.method === 'card')!
    expect(card.priceCents).toBe(54000)
    expect(card.totalCents).toBe(54000 + card.processingFeeCents)
  })

  it('records pay_method on buy, card returns a hosted checkout on the shared return derivation', async () => {
    const { eventId, optionId } = await camp()
    const { parent, kid } = await junior('Dan Parent', 'Leo Kim')
    const venmo = await as(parent)('events.register', { eventId, optionId, playerId: kid.id, photoConsent: true, method: 'venmo' } as never)
    expect(venmo.checkoutUrl).toBeNull()
    expect(venmo.registration.payMethod).toBe('venmo')
    const { parent: parent2, kid: kid2 } = await junior('Eve Parent', 'Eli Kim')
    const card = await as(parent2)('events.register', { eventId, optionId, playerId: kid2.id, photoConsent: true, method: 'card' } as never)
    expect(card.registration.payMethod).toBe('card')
    expect(typeof card.checkoutUrl).toBe('string')
    const back = new URL(await simulate(db, 'checkout', new URL(card.checkoutUrl!).searchParams.get('id')!))
    expect(back.host).toBe(new URL(appUrl()).host)
    expect(back.pathname).toBe('/pay/return')
    expect(back.searchParams.get('status')).toBe('paid')
  })

  it('marks sent for in-app methods via events.markSent', async () => {
    const { eventId, optionId } = await camp()
    const { parent, kid } = await junior('Dan Parent', 'Leo Kim')
    const signed = await as(parent)('events.register', { eventId, optionId, playerId: kid.id, photoConsent: true, method: 'venmo' } as never)
    const done = await as(parent)('events.markSent', { registrationId: signed.registration.id, method: 'venmo' })
    expect(done).toBeTruthy()
    const row = (await db.query<{ sent: Date | null }>(`SELECT sent_at AS sent FROM event_registrations WHERE id = $1`, [signed.registration.id]))[0]
    expect(row.sent).not.toBeNull()
  })
})
