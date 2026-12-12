import { beforeEach, describe, expect, it } from 'vitest'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { db } from '@/server/db'
import { getPayee } from '@/server/modules/payments/direct'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const VENMO_QR = 'https://venmo.com/code?user_id=3141592653589793238&created=1732500000'

async function screenshot(text: string): Promise<string> {
  const qr = await QRCode.toBuffer(text, { width: 500, margin: 2 })
  const base = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1170" height="2532"><rect width="1170" height="2532" fill="#3d95ce"/><rect x="80" y="300" width="1010" height="1400" rx="40" fill="#fff"/></svg>')
  return (await sharp(base).composite([{ input: qr, left: 335, top: 600 }]).jpeg({ quality: 85 }).toBuffer()).toString('base64')
}

const byMethod = (view: Awaited<ReturnType<typeof getView>>) => Object.fromEntries(view.methods.map((m) => [m.method, m]))
const getView = (actor: Parameters<typeof as>[0]) => as(actor)('payHow.get', {})

describe('payHow.get: the provider’s own How you get paid', () => {
  it('lists Venmo, Zelle, Card and Cash in that order with on/off and a one-line summary, and follows every edit', async () => {
    const coach = await makeProvider('Alex Rivera')
    const empty = await getView(coach)
    expect(empty.methods.map((m) => m.method)).toEqual(['venmo', 'zelle', 'card', 'cash'])
    expect(empty.methods.map((m) => [m.on, m.summary])).toEqual([[false, 'Not set'], [false, 'Not set'], [false, 'Payouts not connected'], [true, 'On']])
    const stamped = async () => (await db.query<{ s: boolean }>(`SELECT pay_setup_at IS NOT NULL AS s FROM providers WHERE id = $1`, [coach.providerId]))[0].s
    expect(empty.ready).toBe(await stamped())

    await as(coach)('payHow.update', { venmoHandle: '@alex-rivera-tennis', zelleContact: 'Alex@Example.com', takesCash: true })
    await connectPayouts(coach)
    const view = await getView(coach)
    expect(byMethod(view)).toMatchObject({
      venmo: { on: true, summary: '@alex-rivera-tennis', hasQr: false },
      zelle: { on: true, summary: 'alex@example.com' },
      card: { on: true, summary: 'Payouts connected' },
      cash: { on: true, summary: 'On' },
    })
    expect(view.ready).toBe(true)
    expect(view.ready).toBe(await stamped())

    await as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/jpeg', data: await screenshot(VENMO_QR) })
    expect(byMethod(await getView(coach)).venmo).toMatchObject({ hasQr: true })
    expect((await getView(coach)).venmoQr).toBe(VENMO_QR)
    await as(coach)('payHow.removeQr', { kind: 'venmo' })
    expect(byMethod(await getView(coach)).venmo.hasQr).toBe(false)
    await as(coach)('payHow.update', { zelleContact: null, takesCash: false })
    expect(byMethod(await getView(coach)).zelle).toMatchObject({ on: false, summary: 'Not set' })
    expect(byMethod(await getView(coach)).cash).toMatchObject({ on: false, summary: 'Off' })
  })

  it('is one source: the same stored values feed the Pay sheet payee, the edit result and provider.settings', async () => {
    const coach = await makeProvider('Alex Rivera')
    const saved = await as(coach)('payHow.update', { venmoHandle: '@alex-rivera-tennis', zelleContact: '(415) 555-0101', takesCash: true })
    await as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/jpeg', data: await screenshot(VENMO_QR) })
    const view = await getView(coach)
    const payee = await getPayee(db, coach.providerId)
    expect([payee.venmoHandle, payee.venmoQr, payee.zelleContact, payee.zelleQr, payee.name, payee.userId]).toEqual([view.venmoHandle, view.venmoQr, view.zelleContact, view.zelleQr, 'Alex Rivera', coach.userId])
    const { methods, ready, ...settingsShape } = view
    void methods; void ready
    expect((await as(coach)('provider.settings', {})).payHow).toEqual(settingsShape)
    expect({ ...settingsShape, venmoQr: null }).toEqual({ ...saved, venmoQr: null })
  })

  it('works the same for a paid hitter, and is refused for anyone without a provider account', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await as(hitter)('payHow.update', { venmoHandle: '@sam-hits', takesCash: true })
    expect(byMethod(await getView(hitter))).toMatchObject({ venmo: { on: true, summary: '@sam-hits' }, cash: { on: true } })
    const player = await makeUser('Maya Chen')
    await expect(as(player)('payHow.get', {})).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(null)('payHow.get', {})).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('keeps today’s edit rules: a method still in use cannot be removed', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: '@alex-rivera-tennis' })
    await makeSeries(coach, { methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(3) })
    await expect(as(coach)('payHow.update', { venmoHandle: null })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'method_in_use' } })
    expect(byMethod(await getView(coach)).venmo.on).toBe(true)
  })
})

describe('ready is the stored setup stamp, not booking readiness', () => {
  const stamped = async (providerId: string) => (await db.query<{ s: boolean }>(`SELECT pay_setup_at IS NOT NULL AS s FROM providers WHERE id = $1`, [providerId]))[0].s
  const setup = (actor: Parameters<typeof as>[0]) => as(actor)('coach.setupSteps', {})

  it('a new provider with no stamp has cash On by default, ready false, and cannot take bookings', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    expect(await stamped(coach.providerId)).toBe(false)
    const view = await getView(coach)
    expect(byMethod(view)).toMatchObject({ cash: { on: true, summary: 'On' }, venmo: { on: false }, zelle: { on: false }, card: { on: false } })
    expect(view.ready).toBe(false)
    expect(view.takesCash).toBe(true)
    expect((await setup(coach)).canTakeBookings).toBe(false)
  })

  it('a connected card can take bookings with no stamp while ready stays false', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await connectPayouts(coach)
    expect(await stamped(coach.providerId)).toBe(false)
    const view = await getView(coach)
    expect(view.ready).toBe(false)
    expect(byMethod(view).card.on).toBe(true)
    expect((await setup(coach)).canTakeBookings).toBe(true)
  })

  it('saving a method stamps the setup, ready follows the stamp and booking readiness comes from the setup steps', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await as(coach)('payHow.update', { venmoHandle: '@alex-rivera-tennis' })
    const view = await getView(coach)
    expect(await stamped(coach.providerId)).toBe(true)
    expect(view.ready).toBe(true)
    expect((await setup(coach)).canTakeBookings).toBe(true)
    await db.query(`UPDATE providers SET pay_setup_at = NULL WHERE id = $1`, [coach.providerId])
    expect((await getView(coach)).ready).toBe(false)
    expect((await setup(coach)).canTakeBookings).toBe(false)
  })

  it('only turning cash on stamps the setup: saving cash off does not, and an empty save does not', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await connectPayouts(coach)
    await as(coach)('payHow.update', {})
    await as(coach)('payHow.update', { takesCash: false })
    expect(byMethod(await getView(coach)).cash.on).toBe(false)
    expect(await stamped(coach.providerId)).toBe(false)
    expect((await getView(coach)).ready).toBe(false)
    await as(coach)('payHow.update', { takesCash: true })
    expect(await stamped(coach.providerId)).toBe(true)
    expect((await getView(coach)).ready).toBe(true)
  })

  it('reading it never stamps anything', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await getView(coach)
    await getView(coach)
    expect(await stamped(coach.providerId)).toBe(false)
  })
})

describe('the payer’s Pay sheet shows only what the session accepts and the coach has set up', () => {
  it('no payout status, no unpublished method and no private setting in the payer payload', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: '@alex-rivera-tennis', zelleContact: 'alex@example.com', takesCash: true })
    await as(coach)('payHow.uploadQr', { kind: 'venmo', contentType: 'image/jpeg', data: await screenshot(VENMO_QR) })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['venmo', 'cash'], priceCents: 9000, startDate: daysFromToday(3) })
    const dave = await makeUser('Dave Kim')
    const booked = await as(dave)('bookings.create', { sessionId, method: 'venmo' })
    const page = await as(dave)('bookings.get', { bookingId: booked.booking.id })
    expect(page.howToPay).toMatchObject({ venmo: { handle: 'alex-rivera-tennis', qr: VENMO_QR }, zelle: null, cash: true, payeeName: 'Alex Rivera' })
    const text = JSON.stringify(page)
    for (const forbidden of ['chargesEnabled', 'payoutsEnabled', 'takesCash', 'stripe', 'methodChoices', 'paySetUp', 'ready']) expect(text).not.toContain(forbidden)
    expect(text).not.toContain('alex@example.com')
    expect(text).not.toContain('Payouts')
  })
})
