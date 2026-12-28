import { beforeEach, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MoneyLedgerRowView } from '@/app/(app)/money/money-ledger-row'
import { daysFromToday } from '../helpers/days'
import { matchAppRoute } from '@/lib/app-routes'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { addJunior, createBooking, createEvent, updatePayMethods, getBooking, getHostedEvent, getRegistration, listLedger, markOrderPaid, markOrderSent, publishEvent, registerForEvent } from '@/api/sdk.gen'
import { as } from '../helpers/run'
import type { Actor } from '../helpers/factories'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const ledger = (actor: Actor, before?: string) => as(actor)(listLedger, { query: { timezone: 'UTC', before: before ?? undefined } })
const everyRow = (l: Awaited<ReturnType<typeof ledger>>) => [...l.pending, ...l.completed.flatMap((m) => m.rows)]

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis', takesCash: true } })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)(addJunior, { body: { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } }))!.id
  const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
  const lesson = (title: string, over: Record<string, unknown> = {}) => makeSeries(coach, {
    title, audience: 'all', capacity: 4, methods: ['card', 'venmo', 'cash'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(5), ...over,
  })
  return { coach, dave, mia, leo, lesson }
}

async function opens(viewer: Actor, kind: string, ref: string) {
  if (kind === 'booking') return (await as(viewer)(getBooking, { path: { bookingId: ref } })).booking.id === ref
  return (await as(viewer)(getRegistration, { path: { registrationId: ref } })).registration.id === ref
}

describe('money.ledger rows and the detail pages they can open', () => {
  it('a single booking and a single registration row open the existing /b and /r details for the payer and for the coach', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)(createBooking, { body: { sessionId, playerIds: [mia], method: 'card' } })
    await payCheckout(booked.checkoutUrl)
    const made = await as(coach)(createEvent, { body: { locationName: 'Rally Park',
      title: 'Winter Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } })
    await as(coach)(publishEvent, { path: { eventId: made.event.id } })
    const optionId = (await as(coach)(getHostedEvent, { path: { eventId: made.event.id } })).options[0].id
    const signed = await as(dave)(registerForEvent, { path: { eventId: made.event.id }, body: { photoConsent: true, method: 'venmo', entries: [{ playerId: mia, optionId }] } })
    for (const viewer of [dave, coach]) {
      const rows = everyRow(await ledger(viewer))
      expect(rows.map((r) => r.kind).sort()).toEqual(['booking', 'registration'])
      for (const r of rows) {
        const href = r.kind === 'booking' ? `/b/${r.ref}` : `/r/${r.ref}`
        expect(href).toBe(r.kind === 'booking' ? `/b/${booked.booking.id}` : `/r/${signed.registrations[0].id}`)
        expect(matchAppRoute(href)?.route.screen).toBe(r.kind === 'booking' ? 'booking' : 'registration')
        expect(await opens(viewer, r.kind, r.ref)).toBe(true)
      }
    }
  })

  it('a whole-order lesson row carries only the order id: there is no order page, so the row alone has no detail link (camp orders are the same row kind, pinned in money-ledger-view)', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000, methods: ['venmo'] })
    const booked = await as(dave)(createBooking, { body: { sessionId, playerIds: [mia, leo], method: 'venmo' } })
    await startSession(sessionId)
    for (const viewer of [dave, coach]) {
      const [row] = (await ledger(viewer)).pending
      expect(row).toMatchObject({ kind: 'order', ref: booked.order!.id })
      expect(matchAppRoute(`/orders/${row.ref}`)).toBeNull()
    }
    await as(dave)(markOrderSent, { path: { orderId: booked.order!.id }, body: { method: 'venmo' } })
    await as(coach)(markOrderPaid, { path: { orderId: booked.order!.id }, body: { method: 'venmo' } })
    const done = (await ledger(dave)).completed.flatMap((m: { rows: unknown[] }) => m.rows)
    expect(done).toEqual([expect.objectContaining({ kind: 'order', ref: booked.order!.id })])
  })


  it('a focused ledger row carries its ref, highlight and current marker; others carry only the ref', () => {
    const row = {
      ref: 'bkg_1', person: 'Alex', what: 'Private lesson', photoUrl: null, dateText: 'Dec 1', method: null,
      label: 'x', amountText: '$90', remindedText: null, actions: [], destination: null,
    } as never
    const reload = async () => {}
    const html = renderToStaticMarkup(createElement(MoneyLedgerRowView, { row, isPending: true, reload, focused: true }))
    expect(html).toContain('data-ledger-ref="bkg_1"')
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('bg-emerald-pearl-pearl-white')
    const plain = renderToStaticMarkup(createElement(MoneyLedgerRowView, { row, isPending: true, reload }))
    expect(plain).toContain('data-ledger-ref="bkg_1"')
    expect(plain).not.toContain('aria-current')
  })
})
