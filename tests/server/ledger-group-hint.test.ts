import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { allGroup } from '@/server/modules/payments/ledger'
import { resetDb } from '../helpers/db'
import { answerClaimChecks, connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const ledger = (actor: Actor) => as(actor)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
const rowsOf = async (actor: Actor) => {
  const l = await ledger(actor)
  return [...l.pending, ...l.completed.flatMap((m) => m.rows)]
}
const hint = async (actor: Actor, what: string) => (await rowsOf(actor)).filter((r) => r.what === what).map((r) => ({ id: r.id, group: (r as { group?: true }).group, hasKey: 'group' in r }))

const KINDS = [
  { kind: 'group', title: 'Group lesson', group: true, capacity: 4 },
  { kind: 'semi_private', title: 'Semi lesson', group: true, capacity: 2 },
  { kind: 'private', title: 'Private lesson', group: false, capacity: 1 },
  { kind: 'hitting', title: 'Paid hitting', group: false, capacity: 1 },
] as const

async function coach() {
  const c = await makeProvider('Alex Rivera', { hitting: true })
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  return c
}

describe('the ledger group hint on a pending row', () => {
  it('is true for a group or semi-private lesson on both sides, and absent for a private lesson or paid hitting', async () => {
    const alex = await coach()
    for (const [i, k] of KINDS.entries()) {
      const { sessionIds: [sessionId] } = await makeSeries(alex, { kind: k.kind, title: k.title, capacity: k.capacity, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3 + i) })
      const maya = await makeUser(`Maya ${k.kind}`)
      const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
      await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
      const coachRows = await hint(alex, k.title)
      const payerRows = await hint(maya, k.title)
      expect(coachRows.length, k.kind).toBeGreaterThan(0)
      expect(payerRows.length, k.kind).toBeGreaterThan(0)
      for (const row of [...coachRows, ...payerRows]) {
        expect(row.group, `${k.kind} ${row.id}`).toBe(k.group ? true : undefined)
        expect(row.hasKey, `${k.kind} key present only when true`).toBe(k.group)
      }
    }
  })

  it('is true for a camp registration and never exposes a participant or an id', async () => {
    const alex = await coach()
    await connectPayouts(alex)
    await verifySafety(alex)
    const made = await as(alex)('events.create', {
      kind: 'camp', title: 'Junior Camp', audience: 'all', methods: ['venmo'], capacity: 10,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
    } as never)
    await as(alex)('events.publish', { eventId: made.event.id })
    const optionId = (await as(alex)('events.get', { eventId: made.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    await as(maya)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-group-hint', entries: [{ playerId: maya.playerId, optionId }] })
    const rows = [...(await hint(alex, 'Junior Camp')), ...(await hint(maya, 'Junior Camp'))]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.group).toBe(true)
    const keys = new Set((await rowsOf(alex)).flatMap((r) => Object.keys(r)))
    expect([...keys].filter((k) => /user|counterpart|participant|player/i.test(k))).toEqual([])
  })
})

async function paidThenRefunded(kind: 'group' | 'semi_private' | 'private', title: string, capacity: number) {
  const alex = await coach()
  await as(alex)('provider.update', { noShowFeePct: 25 })
  const { sessionIds: [sessionId] } = await makeSeries(alex, { kind, title, capacity, priceCents: 10000, methods: ['cash', 'venmo'], repeatWeekdays: null })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
  await startSession(sessionId, 2)
  await as(alex)('bookings.markPaid', { bookingId: booking.id })
  return { alex, maya, bookingId: booking.id as string }
}

describe('the ledger group hint on completed rows and direct refunds', () => {
  it('marks the received-in-cash completed row for a group lesson and not for a private lesson', async () => {
    const group = await paidThenRefunded('group', 'Group lesson', 4)
    expect((await hint(group.alex, 'Group lesson')).filter((r) => r.id.startsWith('outside:'))).toEqual([expect.objectContaining({ group: true })])
    expect((await hint(group.maya, 'Group lesson')).filter((r) => r.id.startsWith('outside:'))).toEqual([expect.objectContaining({ group: true })])
    await resetDb()
    const semi = await paidThenRefunded('semi_private', 'Semi lesson', 2)
    expect((await hint(semi.alex, 'Semi lesson')).filter((r) => r.id.startsWith('outside:'))).toEqual([expect.objectContaining({ group: true })])
    await resetDb()
    const priv = await paidThenRefunded('private', 'Private lesson', 1)
    expect((await hint(priv.alex, 'Private lesson')).filter((r) => r.id.startsWith('outside:'))).toEqual([expect.objectContaining({ group: undefined, hasKey: false })])
  })

  it('marks a direct refund by the same rule, on the coach’s and the payer’s rows', async () => {
    for (const [kind, title, capacity, expected] of [['group', 'Group lesson', 4, true], ['private', 'Private lesson', 1, false]] as const) {
      await resetDb()
      const { alex, maya, bookingId } = await paidThenRefunded(kind, title, capacity)
      await as(alex)('bookings.attendance', { bookingId, outcome: 'no_show' })
      await answerClaimChecks(alex)
      await as(alex)('bookings.refundSent', { bookingId })
      const refunds = [...(await hint(alex, title)), ...(await hint(maya, title))].filter((r) => r.id.startsWith('directRefund:'))
      expect(refunds.length, kind).toBeGreaterThan(0)
      for (const row of refunds) expect(row.hasKey, `${kind} ${row.id}`).toBe(expected)
    }
  })

  it('never writes the key as false', async () => {
    const { alex } = await paidThenRefunded('private', 'Private lesson', 1)
    for (const row of await rowsOf(alex)) expect((row as { group?: unknown }).group).not.toBe(false)
  })
})

describe('allGroup', () => {
  it('needs every member to be group-type: mixed, private, unknown and empty never qualify', () => {
    expect(allGroup([{ isGroup: true }])).toBe(true)
    expect(allGroup([{ isGroup: true }, { isGroup: true }])).toBe(true)
    expect(allGroup([{ isGroup: true }, { isGroup: false }])).toBe(false)
    expect(allGroup([{ isGroup: true }, { isGroup: null }])).toBe(false)
    expect(allGroup([{ isGroup: false }])).toBe(false)
    expect(allGroup([{ isGroup: null }])).toBe(false)
    expect(allGroup([])).toBe(false)
  })
})

describe('the group hint needs every member of an order, end to end', () => {
  async function ordered(order: 'group-first' | 'private-first' | 'all-group') {
    const alex = await coach()
    await connectPayouts(alex)
    await verifySafety(alex)
    await as(alex)('payHow.update', { venmoHandle: 'alex-rivera-tennis', takesCash: true })
    const dave = await makeUser('Dave Kim')
    const year = new Date().getUTCFullYear()
    const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${year - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
    const groupSession = (await makeSeries(alex, { kind: 'group', title: 'Junior clinic', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 9000, repeatWeekdays: null, startDate: daysFromToday(4) })).sessionIds[0]
    const privateOffering = (await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, repeatWeekdays: null, startDate: daysFromToday(5) })).offering.id as string
    const booked = await as(dave)('bookings.create', { sessionId: groupSession, playerIds: [noah, leo], method: 'venmo', requestId: `req-group-hint-${order}` })
    const members = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position`, [booked.order!.id])
    expect(members).toHaveLength(2)
    if (order !== 'all-group') {
      await db.query(`UPDATE bookings SET offering_id = $2 WHERE id = $1`, [members[order === 'group-first' ? 1 : 0].id, privateOffering])
    }
    await startSession(groupSession)
    return { alex, dave, leadBookingId: members[0].id }
  }

  const orderRows = async (actor: Actor) => (await rowsOf(actor)).filter((r) => r.kind === 'order')

  for (const [order, expected] of [['group-first', false], ['private-first', false], ['all-group', true]] as const) {
    it(`${order}: the order's pending and completed rows ${expected ? 'carry' : 'omit'} the hint for both the coach and the payer`, async () => {
      const { alex, dave, leadBookingId } = await ordered(order)
      const pendingCoach = (await ledger(alex)).pending.filter((r) => r.kind === 'order')
      const pendingPayer = (await ledger(dave)).pending.filter((r) => r.kind === 'order')
      expect(pendingCoach).toHaveLength(1)
      expect(pendingPayer).toHaveLength(1)
      for (const row of [...pendingCoach, ...pendingPayer]) expect('group' in row, `${order} pending ${row.side}`).toBe(expected)

      const gotIt = pendingCoach[0].actions.find((a) => a.key === 'gotIt')
      expect(gotIt, 'the coach can mark the whole order paid').toBeDefined()
      await as(alex)(gotIt!.command as never, { ...gotIt!.input, method: gotIt!.defaultMethod ?? 'venmo' } as never)
      const receipts = await db.query<{ bookingId: string }>(`SELECT booking_id AS "bookingId" FROM outside_receipts`)
      expect(receipts.length, 'one receipt per member, so the completed row has every member behind it').toBe(2)
      await db.query(`UPDATE outside_receipts SET received_at = received_at + interval '1 second' WHERE booking_id = $1`, [leadBookingId])
      const doneCoach = (await orderRows(alex)).filter((r) => r.id.startsWith('outside:'))
      const doneDave = (await orderRows(dave)).filter((r) => r.id.startsWith('outside:'))
      expect(doneCoach.length, 'completed order row for the coach').toBeGreaterThan(0)
      expect(doneDave.length, 'completed order row for the payer').toBeGreaterThan(0)
      for (const row of [...doneCoach, ...doneDave]) expect('group' in row, `${order} completed ${row.side}`).toBe(expected)
    })
  }

  it('a direct refund whose occurrence cannot be resolved omits the key, and the same refund with a resolved group lesson carries it', async () => {
    const { alex, maya, bookingId } = await paidThenRefunded('group', 'Group lesson', 4)
    await as(alex)('bookings.attendance', { bookingId, outcome: 'no_show' })
    await answerClaimChecks(alex)
    await as(alex)('bookings.refundSent', { bookingId })
    const resolved = [...(await hint(alex, 'Group lesson')), ...(await hint(maya, 'Group lesson'))].filter((r) => r.id.startsWith('directRefund:'))
    expect(resolved.length).toBeGreaterThan(0)
    for (const row of resolved) expect(row.group, `${row.id}`).toBe(true)

    const [{ offeringId }] = await db.query<{ offeringId: string }>(`SELECT offering_id AS "offeringId" FROM bookings WHERE id = $1`, [bookingId])
    await db.query(`ALTER TABLE bookings ALTER COLUMN offering_id DROP NOT NULL`)
    try {
      await db.query(`UPDATE bookings SET offering_id = NULL WHERE id = $1`, [bookingId])
      const unresolved = [...(await rowsOf(alex)), ...(await rowsOf(maya))].filter((r) => r.id.startsWith('directRefund:'))
      expect(unresolved.length).toBeGreaterThan(0)
      for (const row of unresolved) expect('group' in row, `${row.id} has no kind to read, so no hint`).toBe(false)
    } finally {
      await db.query(`UPDATE bookings SET offering_id = $2 WHERE id = $1`, [bookingId, offeringId])
      await db.query(`ALTER TABLE bookings ALTER COLUMN offering_id SET NOT NULL`)
    }
  })
})
