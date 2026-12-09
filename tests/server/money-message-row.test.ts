import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { distinctPerson } from '@/server/modules/payments/ledger'
import { issueMessageRef, checkMessageRef, MESSAGE_REF_TTL_MS } from '@/server/modules/payments/message-ref'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
afterEach(() => vi.useRealTimers())

const ZONE = 'America/Los_Angeles'
const ledger = (actor: Actor, messageRefs = true) => as(actor)('money.ledger', { timezone: ZONE, before: null, ...(messageRefs ? { messageRefs } : {}) })
const pendingRef = async (actor: Actor, what: string) => {
  const row = (await ledger(actor)).pending.find((r) => r.what === what)
  if (!row?.messageRef) throw new Error(`no ref for ${what}`)
  return row.messageRef
}
const threads = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversations`))[0].n

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const maya = await makeUser('Maya Chen')
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
  return { coach, maya, bookingId: booking.id as string }
}

describe('money.ledger asks for message references only when told to', () => {
  it('returns no reference to an older client, and one reference per row, with no person id inside it, to a client that asks', async () => {
    const { coach, maya } = await world()
    for (const [actor, other] of [[coach, maya], [maya, coach]] as const) {
      const plain = await ledger(actor, false)
      expect(JSON.stringify(plain)).not.toContain('messageRef')
      const asked = await ledger(actor)
      const rows = [...asked.pending, ...asked.completed.flatMap((m) => m.rows)]
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        expect(typeof row.messageRef).toBe('string')
        const payload = Buffer.from(row.messageRef!.split('.')[0], 'base64url').toString('utf8')
        expect(payload).not.toContain(other.userId.replace(/^usr_/, ''))
        expect(payload).toContain(actor.userId)
      }
      expect(JSON.stringify(asked)).not.toContain(other.userId)
    }
  })

  it('leaves everything else in the ledger exactly as it was', async () => {
    const { coach } = await world()
    const strip = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => (key === 'messageRef' ? undefined : v)))
    expect(strip(await ledger(coach))).toEqual(strip(await ledger(coach, false)))
  })
})

describe('money.messageRow starts the conversation only through the existing rules', () => {
  it('opens the direct conversation from the coach’s row and from the payer’s row, and opens the same one again', async () => {
    const { coach, maya } = await world()
    const before = await threads()
    const fromCoach = await as(coach)('money.messageRow', { messageRef: await pendingRef(coach, 'Clinic') })
    const fromMaya = await as(maya)('money.messageRow', { messageRef: await pendingRef(maya, 'Clinic') })
    expect(fromCoach.threadId).toBe(fromMaya.threadId)
    expect((await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [fromCoach.threadId])).map((r) => r.userId).sort())
      .toEqual([coach.userId, maya.userId].sort())
    expect(await threads()).toBe(before + 1)
    expect((await as(coach)('money.messageRow', { messageRef: await pendingRef(coach, 'Clinic') })).threadId).toBe(fromCoach.threadId)
    expect(await threads()).toBe(before + 1)
  })

  it('refuses a tampered, truncated, malformed or foreign-signed reference and starts nothing', async () => {
    const { coach } = await world()
    const ref = await pendingRef(coach, 'Clinic')
    const [body, mac] = ref.split('.')
    const flip = (text: string) => text.slice(0, -1) + (text.endsWith('A') ? 'B' : 'A')
    const before = await threads()
    for (const bad of [`${flip(body)}.${mac}`, `${body}.${flip(mac)}`, body, `${body}.`, `.${mac}`, `${body}.${mac}.x`, 'not-a-reference', `${Buffer.from('{}').toString('base64url')}.${mac}`]) {
      await expect(as(coach)('money.messageRow', { messageRef: bad }), bad.slice(0, 12)).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(await threads()).toBe(before)
  })

  it('refuses another account’s reference and a reference to a row that is not in the account’s own Money list', async () => {
    const { coach, maya } = await world()
    const dave = await makeUser('Dave Kim')
    const before = await threads()
    await expect(as(dave)('money.messageRow', { messageRef: await pendingRef(coach, 'Clinic') })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(dave)('money.messageRow', { messageRef: await pendingRef(maya, 'Clinic') })).rejects.toMatchObject({ code: 'not_found' })
    const row = (await ledger(coach)).pending.find((r) => r.what === 'Clinic')!
    const unrelated = issueMessageRef({ viewer: dave.userId, rowId: row.id, before: null, timezone: ZONE })
    await expect(as(dave)('money.messageRow', { messageRef: unrelated })).rejects.toMatchObject({ code: 'not_found' })
    expect(await threads()).toBe(before)
  })

  it('refuses a reference to a row that has gone, and starts nothing', async () => {
    const { coach, bookingId } = await world()
    const ref = await pendingRef(coach, 'Clinic')
    const before = await threads()
    await as(coach)('bookings.markPaid', { bookingId })
    await expect(as(coach)('money.messageRow', { messageRef: ref })).rejects.toMatchObject({ code: 'not_found' })
    expect(await threads()).toBe(before)
  })

  it('refuses an expired reference with a refresh prompt, and starts nothing', async () => {
    const { coach } = await world()
    const ref = await pendingRef(coach, 'Clinic')
    const before = await threads()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + MESSAGE_REF_TTL_MS + 1000)
    await expect(as(coach)('money.messageRow', { messageRef: ref })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'message_ref_expired' } })
    expect(await threads()).toBe(before)
  })

  it('refuses when either person has blocked the other, without starting a conversation', async () => {
    const { coach, maya } = await world()
    const ref = await pendingRef(maya, 'Clinic')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [coach.userId, maya.userId])
    const before = await threads()
    await expect(as(maya)('money.messageRow', { messageRef: ref })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await threads()).toBe(before)
  })

  it('needs exactly one other person behind the row', () => {
    expect(distinctPerson(['usr_a'])).toBe('usr_a')
    expect(distinctPerson(['usr_a', 'usr_a'])).toBe('usr_a')
    expect(distinctPerson(['usr_a', 'usr_b'])).toBeNull()
    expect(distinctPerson(['usr_a', ''])).toBeNull()
    expect(distinctPerson([''])).toBeNull()
    expect(distinctPerson([])).toBeNull()
  })

  it('verifies references only for the account they were issued to, and only until they expire', () => {
    const claim = { viewer: 'usr_1', rowId: 'pending:booking:b1:receive', before: null, timezone: ZONE }
    const ref = issueMessageRef(claim, 1_000)
    expect(checkMessageRef(ref, 'usr_1', 1_000 + MESSAGE_REF_TTL_MS - 1)).toEqual({ kind: 'ok', claim })
    expect(checkMessageRef(ref, 'usr_1', 1_000 + MESSAGE_REF_TTL_MS)).toEqual({ kind: 'expired' })
    expect(checkMessageRef(ref, 'usr_2', 1_500)).toEqual({ kind: 'invalid' })
    expect(checkMessageRef(issueMessageRef({ ...claim, before: '2026-11' }, 1_000), 'usr_1', 1_500)).toMatchObject({ kind: 'ok', claim: { before: '2026-11' } })
  })
})

const allRows = async (actor: Actor) => {
  const l = await ledger(actor)
  return [...l.pending, ...l.completed.flatMap((m) => m.rows)]
}
const forge = (actor: Actor, rowId: string) => issueMessageRef({ viewer: actor.userId, rowId, before: null, timezone: ZONE })

async function orderWorld() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const year = new Date().getUTCFullYear()
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${year - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const sessionId = (await makeSeries(coach, { kind: 'group', title: 'Junior clinic', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 9000, repeatWeekdays: null, startDate: daysFromToday(4) })).sessionIds[0]
  const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-message-order' })
  const members = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position`, [booked.order!.id])
  expect(members).toHaveLength(2)
  await startSession(sessionId)
  return { coach, dave, members: members.map((m) => m.id) }
}

const gotIt = async (coach: Actor, order: Pick<Awaited<ReturnType<typeof ledger>>['pending'][number], 'actions'>) => {
  const action = order.actions.find((a) => a.key === 'gotIt')!
  await as(coach)(action.command as never, { ...(action.input as object), method: (action as { defaultMethod?: string }).defaultMethod ?? 'venmo' } as never)
}

describe('a message reference is issued only for one other person', () => {
  it('a grouped order with the same person behind every member has a reference on its pending and completed rows, for both sides, and opens one conversation', async () => {
    const { coach, dave } = await orderWorld()
    const pendingCoach = (await ledger(coach)).pending.find((r) => r.kind === 'order')!
    const pendingDave = (await ledger(dave)).pending.find((r) => r.kind === 'order')!
    expect(pendingCoach.messageRef).toBeTruthy()
    expect(pendingDave.messageRef).toBeTruthy()
    const before = await threads()
    const a = await as(coach)('money.messageRow', { messageRef: pendingCoach.messageRef! })
    const b = await as(dave)('money.messageRow', { messageRef: pendingDave.messageRef! })
    expect(a.threadId).toBe(b.threadId)
    expect(await threads()).toBe(before + 1)

    await gotIt(coach, pendingCoach)
    const doneCoach = (await allRows(coach)).filter((r) => r.kind === 'order' && r.id.startsWith('outside:'))
    const doneDave = (await allRows(dave)).filter((r) => r.kind === 'order' && r.id.startsWith('outside:'))
    expect(doneCoach.length).toBeGreaterThan(0)
    expect(doneDave.length).toBeGreaterThan(0)
    for (const row of [...doneCoach, ...doneDave]) expect(row.messageRef, row.id).toBeTruthy()
    expect((await as(coach)('money.messageRow', { messageRef: doneCoach[0].messageRef! })).threadId).toBe(a.threadId)
    expect((await as(dave)('money.messageRow', { messageRef: doneDave[0].messageRef! })).threadId).toBe(a.threadId)
  })

  it('an order whose members have different people on the other side gets no reference, pending or completed, and a validly signed reference for it is still refused without a conversation', async () => {
    const { coach, members } = await orderWorld()
    const eve = await makeUser('Eve Park')
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [members[1], eve.userId])
    const pendingOrder = (await ledger(coach)).pending.find((r) => r.kind === 'order')!
    expect(pendingOrder, 'one aggregated order row for the coach').toBeDefined()
    expect('messageRef' in pendingOrder).toBe(false)
    const before = await threads()
    await expect(as(coach)('money.messageRow', { messageRef: forge(coach, pendingOrder.id) })).rejects.toMatchObject({ code: 'not_found' })

    await gotIt(coach, pendingOrder)
    const done = (await allRows(coach)).filter((r) => r.kind === 'order' && r.id.startsWith('outside:'))
    expect(done.length).toBeGreaterThan(0)
    for (const row of done) {
      expect('messageRef' in row, row.id).toBe(false)
      await expect(as(coach)('money.messageRow', { messageRef: forge(coach, row.id) }), row.id).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(await threads()).toBe(before)
  })

  it('a row whose other person is the viewer gets no reference and a signed one is refused', async () => {
    const { coach, members } = await orderWorld()
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = ANY($1::text[])`, [members, coach.userId])
    const rows = (await allRows(coach)).filter((r) => r.kind === 'order' || r.kind === 'booking')
    expect(rows.length).toBeGreaterThan(0)
    const before = await threads()
    for (const row of rows) {
      expect('messageRef' in row, row.id).toBe(false)
      await expect(as(coach)('money.messageRow', { messageRef: forge(coach, row.id) }), row.id).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(await threads()).toBe(before)
  })

  it('a package purchase and a payment with no booking get no reference, and a signed one is refused', async () => {
    const { coach, dave } = await orderWorld()
    const pack = await as(coach)('packages.save', { name: 'One private lesson', credits: 1, priceCents: 9000, durationMinutes: 60, kinds: ['private'] })
    await payCheckout((await as(dave)('packages.buy', { packageId: pack.id })).checkoutUrl)
    const before = await threads()
    const check = async () => {
      const kinds = new Set<string>()
      for (const actor of [coach, dave]) {
        for (const row of (await allRows(actor)).filter((r) => r.kind === 'purchase' || r.kind === 'payment')) {
          kinds.add(row.kind)
          expect('messageRef' in row, `${row.kind} ${row.id}`).toBe(false)
          await expect(as(actor)('money.messageRow', { messageRef: forge(actor, row.id) }), row.id).rejects.toMatchObject({ code: 'not_found' })
        }
      }
      return [...kinds]
    }
    expect(await check()).toEqual(['purchase'])
    await db.query(`UPDATE payments SET package_purchase_id = NULL WHERE package_purchase_id IS NOT NULL`)
    expect(await check()).toEqual(['payment'])
    expect(await threads()).toBe(before)
  })
})
