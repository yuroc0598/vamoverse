import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Row = { kind: string; side: string; state: string; amountCents: number; label: string }
type Ledger = { pending: Row[]; completed: { rows: Row[] }[] }

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
  const threadId = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId as string
  return { coach, maya, sid, bookingId: booking.id, threadId }
}

const rowsOf = (ledger: Ledger) => ledger.completed.flatMap((m) => m.rows)

// #44 Cancelled Venmo payment: a sent-then-cancelled claim must not leave
// Got it / Remind buttons on the payment_sent update (they would settle
// money on a closed booking); it resolves to View payment. Money keeps the
// completed debit, records the refund obligation, and shows the exact rows
// once the coach sends the money back.
describe('cancelled venmo payment: stale actions suppressed, ledger rows exact', () => {
  it('sent-then-cancelled resolves the chat to View payment with the debit standing', async () => {
    const { coach, maya, bookingId, threadId } = await world()
    await as(maya)('bookings.markSent', { bookingId, method: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId })
    const read = await as(coach)('messages.read', { threadId }) as unknown as { messages: { update: { kind: string; action: unknown; secondAction: unknown } | null }[] }
    const sent = read.messages.map((m) => m.update).filter((u) => u && u.kind === 'payment_sent')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ action: { label: 'View payment', path: '/money' }, secondAction: null })
    const mayaLedger = (await as(maya)('money.ledger', { timezone: 'America/Los_Angeles' })) as unknown as Ledger
    expect(mayaLedger.pending).toEqual([])
    const coachLedger = (await as(coach)('money.ledger', { timezone: 'America/Los_Angeles' })) as unknown as Ledger
    expect(rowsOf(coachLedger)).toEqual([])
    expect(coachLedger.pending).toEqual([])
  })

  it('paid-then-cancelled keeps the debit, obliges the refund, and nets to zero once sent back', async () => {
    const { coach, maya, sid, bookingId } = await world()
    await as(maya)('bookings.markSent', { bookingId, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    await as(coach)('sessions.cancel', { sessionId: sid, reason: 'rain' })
    const [due] = await db.query<{ cents: number; sent: Date | null }>(
      `SELECT amount_cents AS cents, sent_at AS sent FROM refunds_due WHERE booking_id = $1`, [bookingId])
    expect(due).toMatchObject({ cents: 6000, sent: null })
    const mayaLedger = (await as(maya)('money.ledger', { timezone: 'America/Los_Angeles' })) as unknown as Ledger
    expect(rowsOf(mayaLedger)).toMatchObject([{ kind: 'booking', side: 'pay', state: 'paid', amountCents: -6000, label: 'Paid by Venmo' }])
    const coachLedger = (await as(coach)('money.ledger', { timezone: 'America/Los_Angeles' })) as unknown as Ledger
    expect(rowsOf(coachLedger)).toMatchObject([{ kind: 'booking', side: 'receive', state: 'paid', amountCents: 6000, label: 'Received' }])
    expect(coachLedger.pending).toMatchObject([{ kind: 'booking', side: 'receive', state: 'due', amountCents: -6000 }])
    await as(coach)('bookings.refundSent', { bookingId })
    const mayaAfter = (await as(maya)('money.ledger', { timezone: 'America/Los_Angeles' })) as unknown as Ledger
    expect(rowsOf(mayaAfter)).toMatchObject([
      { kind: 'booking', side: 'pay', state: 'paid', amountCents: -6000 },
    ])
    expect(mayaAfter.pending).toMatchObject([
      { kind: 'booking', side: 'pay', state: 'sent', amountCents: 6000, label: 'Alex refunded $60' },
    ])
    const coachAfter = (await as(coach)('money.ledger', { timezone: 'America/Los_Angeles' })) as unknown as Ledger
    expect(coachAfter.pending).toEqual([])
    expect(rowsOf(coachAfter)).toMatchObject([
      { kind: 'booking', side: 'receive', state: 'refunded', amountCents: -6000 },
      { kind: 'booking', side: 'receive', state: 'paid', amountCents: 6000 },
    ])
  })
})
