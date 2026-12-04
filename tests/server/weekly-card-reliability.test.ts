import { beforeEach, expect, it, vi } from 'vitest'
import * as database from '@/server/db'
import { processingFeeCents } from '@/lib/fees'
import { weekdayOf } from '@/lib/time'
import { chargeDayBefore } from '@/server/modules/bookings/engine'
import { runEffects, runPaymentJobs } from '@/server/modules/payments/settlement'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, moveSessionSoon, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

const { db } = database
beforeEach(resetDb)

async function heldWeek(kind: 'group' | 'private') {
  const coach = await makeProvider('Alex')
  await connectPayouts(coach)
  const payer = await makeUser('Maya')
  const startDate = inDays(4)
  const endDate = inDays(11)
  const { sessionIds } = await makeSeries(coach, {
    kind, capacity: kind === 'private' ? 1 : 4, startDate, endDate, repeatWeekdays: [weekdayOf(startDate)],
    methods: ['card'], cardTiming: 'at_booking', priceCents: 4000,
  })
  const result = await as(payer)('bookings.create', { sessionId: sessionIds[0], playerIds: [payer.playerId!], useCredit: false, method: 'card', repeat: { untilDate: endDate } })
  expect(result.bookings.map((b) => b.status)).toEqual(['held', 'held'])
  const ids = result.bookings.map((b) => b.id)
  for (const [index, sessionId] of sessionIds.entries()) await moveSessionSoon(sessionId, 2 + index)
  const statuses = () => db.query(`SELECT id, status, payment_status FROM bookings WHERE id = ANY($1::text[])`, [ids])
  const charges = () => db.query(`SELECT booking_id, amount_cents, processing_fee_cents, status FROM payments
    WHERE booking_id = ANY($1::text[]) AND mode = 'off_session' AND purpose = 'booking'`, [ids])
  const setupId = new URL(result.checkoutUrl!).searchParams.get('id')!
  const save = () => payCheckout(result.checkoutUrl)
  return { ids, statuses, charges, setupId, save }
}

const paid = (id: string) => ({ id, status: 'confirmed', payment_status: 'paid' })
const charged = (id: string) => ({ booking_id: id, amount_cents: 4000, processing_fee_cents: processingFeeCents(4000), status: 'succeeded' })

it('charges imminent group weeks after confirmation without trying to open a transaction inside another', async () => {
  const { ids, statuses, charges, save } = await heldWeek('group')
  const realTx = database.tx
  let open = false
  let nested = 0
  const guard = vi.spyOn(database, 'tx').mockImplementation(async (work) => {
    if (open) {
      nested++
      throw new Error('A new transaction was started during checkout confirmation')
    }
    open = true
    try { return await realTx(work) } finally { open = false }
  })
  try { await save() } finally { guard.mockRestore() }
  expect(nested).toBe(0)
  expect(await statuses()).toEqual(expect.arrayContaining(ids.map(paid)))
  expect(await charges()).toHaveLength(2)
  expect(await charges()).toEqual(expect.arrayContaining(ids.map(charged)))
})

it('keeps private confirmations and charges the other lesson when one charge cannot be queued', async () => {
  const { ids: [first, second], statuses, charges, setupId, save } = await heldWeek('private')
  await db.query(`CREATE FUNCTION fail_weekly_charge() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'charge queue unavailable'; END $$ LANGUAGE plpgsql`)
  await db.query(`CREATE TRIGGER fail_weekly_charge BEFORE INSERT ON payments FOR EACH ROW
    WHEN (NEW.booking_id = '${first}' AND NEW.mode = 'off_session') EXECUTE FUNCTION fail_weekly_charge()`)
  try {
    await save()
    expect(await db.query(`SELECT status FROM payments WHERE id = $1`, [setupId])).toEqual([{ status: 'succeeded' }])
    expect(await statuses()).toEqual(expect.arrayContaining([{ id: first, status: 'confirmed', payment_status: 'due' }, paid(second)]))
    expect(await charges()).toEqual([charged(second)])
  } finally {
    await db.query(`DROP TRIGGER fail_weekly_charge ON payments`)
    await db.query(`DROP FUNCTION fail_weekly_charge()`)
  }
  await save()
  await runEffects(db, await chargeDayBefore(db, [first, second]))
  expect(await statuses()).toEqual(expect.arrayContaining([paid(first), paid(second)]))
  expect(await charges()).toHaveLength(2)
  expect(await charges()).toEqual(expect.arrayContaining([charged(first), charged(second)]))
})

it('settles the second weekly charge when applying the first charge outcome throws', async () => {
  const { ids: [first, second], statuses, charges, setupId, save } = await heldWeek('private')
  await db.query(`CREATE FUNCTION fail_weekly_outcome() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'outcome unavailable'; END $$ LANGUAGE plpgsql`)
  await db.query(`CREATE TRIGGER fail_weekly_outcome BEFORE UPDATE ON bookings FOR EACH ROW
    WHEN (OLD.id = '${first}' AND NEW.payment_status = 'paid') EXECUTE FUNCTION fail_weekly_outcome()`)
  try {
    await save()
    expect(await db.query(`SELECT status FROM payments WHERE id = $1`, [setupId])).toEqual([{ status: 'succeeded' }])
    expect(await statuses()).toEqual(expect.arrayContaining([{ id: first, status: 'confirmed', payment_status: 'charging' }, paid(second)]))
    expect(await charges()).toEqual(expect.arrayContaining([{ ...charged(first), status: 'pending' }, charged(second)]))
  } finally {
    await db.query(`DROP TRIGGER fail_weekly_outcome ON bookings`)
    await db.query(`DROP FUNCTION fail_weekly_outcome()`)
  }
  await runPaymentJobs(db)
  expect(await statuses()).toEqual(expect.arrayContaining([paid(first), paid(second)]))
  expect(await charges()).toHaveLength(2)
  expect(await charges()).toEqual(expect.arrayContaining([charged(first), charged(second)]))
})
