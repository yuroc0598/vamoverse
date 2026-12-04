import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { occurrenceDate } from '@/server/modules/payments/ledger'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const ledger = (who: Actor) => as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const lesson = async (days = 4) => (await makeSeries(coach, {
    title: 'Open doubles', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(days), startTime: '09:00', repeatWeekdays: null,
  })).sessionIds[0]
  const avatar = (userId: string, file: string) => db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [userId, `/uploads/${file}.png`])
  return { coach, lesson, avatar }
}

describe('ledger rows carry the activity name and the counterparty photo', () => {
  it('the activity is the offering title alone, not the title with the player appended', async () => {
    const { coach, lesson } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    const [row] = (await ledger(coach)).pending
    expect(row).toMatchObject({ side: 'receive', person: 'Maya', what: 'Open doubles' })
    expect(row.what).not.toContain('·')
    const [mine] = (await ledger(maya)).pending
    expect(mine).toMatchObject({ side: 'pay', person: 'Alex', what: 'Open doubles' })
  })

  it('the payer sees the provider’s public photo, and nothing when the provider has none', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    expect((await ledger(maya)).pending[0].photoUrl).toBeNull()
    await avatar(coach.userId, 'alex')
    expect((await ledger(maya)).pending[0].photoUrl).toBe('/uploads/alex.png')
  })

  it('the provider sees the row’s own adult payer photo, with no roster requirement', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(maya.userId, 'maya')
    expect((await ledger(coach)).pending[0].photoUrl).toBe('/uploads/maya.png')
    await db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1`, [coach.providerId])
    expect((await ledger(coach)).pending[0].photoUrl).toBe('/uploads/maya.png')
  })

  it('a parent paying for a junior’s booking shows the parent’s own adult photo, never the child’s, even when the parent is not a roster student', async () => {
    const { coach, lesson, avatar } = await world()
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const sessionId = await lesson()
    await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await avatar(dave.userId, 'dave')
    await db.query(`UPDATE players SET avatar_url = '/api/photos/noah' WHERE id = $1`, [noah])
    const clientPlayers = await db.query<{ user_id: string | null }>(`SELECT p.user_id FROM clients c JOIN players p ON p.id = c.player_id WHERE c.provider_id = $1`, [coach.providerId])
    expect(clientPlayers.some((p) => p.user_id === dave.userId)).toBe(false)
    const [row] = (await ledger(coach)).pending
    expect(row).toMatchObject({ side: 'receive', person: 'Dave', photoUrl: '/uploads/dave.png' })
    expect(JSON.stringify(row)).not.toContain('noah')
  })

  it('another provider and an unrelated user get no row and so no photo from it', async () => {
    const { lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(maya.userId, 'maya')
    const otherCoach = await makeProvider('Sam Lee')
    const stranger = await makeUser('Zed Stone')
    for (const who of [otherCoach, stranger]) {
      const result = await ledger(who)
      expect(result.pending).toEqual([])
      expect(result.completed).toEqual([])
    }
  })

  it('names one actual occurrence date per row, never a range', async () => {
    const { coach, lesson } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson(4)
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    const [row] = (await ledger(coach)).pending
    expect(row.dateText).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    expect(row.dateText).not.toMatch(/[–-]/)
  })

  it('writes every debit with the true minus sign U+2212, in both the pending and the completed ledger', async () => {
    const { coach, lesson } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    const booked = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    const [pendingDebit] = (await ledger(maya)).pending
    expect(pendingDebit.amountText.charCodeAt(0)).toBe(0x2212)
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    const completed = (await ledger(maya)).completed.flatMap((m) => m.rows).filter((r) => r.side === 'pay')
    expect(completed.length).toBeGreaterThan(0)
    for (const row of completed) expect(row.amountText.charCodeAt(0)).toBe(0x2212)
  })

  it('completed rows keep the same activity name and photos after the coach confirms', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    const booked = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(maya.userId, 'maya')
    await avatar(coach.userId, 'alex')
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    const received = (await ledger(coach)).completed.flatMap((m) => m.rows)[0]
    expect(received).toMatchObject({ side: 'receive', person: 'Maya', what: 'Open doubles', photoUrl: '/uploads/maya.png' })
    const paid = (await ledger(maya)).completed.flatMap((m) => m.rows)[0]
    expect(paid).toMatchObject({ side: 'pay', person: 'Alex', what: 'Open doubles', photoUrl: '/uploads/alex.png' })
  })

  it('fails closed for the payer’s photo when the account is deleted, unconfirmed as an adult, or blocked in either direction', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(maya.userId, 'maya')
    const photo = async () => (await ledger(coach)).pending[0].photoUrl
    expect(await photo()).toBe('/uploads/maya.png')

    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [maya.userId])
    expect(await photo()).toBeNull()
    await db.query(`UPDATE users SET adult_confirmed_at = now() WHERE id = $1`, [maya.userId])
    expect(await photo()).toBe('/uploads/maya.png')

    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [maya.userId])
    expect(await photo()).toBeNull()
    await db.query(`UPDATE users SET deleted_at = NULL WHERE id = $1`, [maya.userId])

    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [coach.userId, maya.userId])
    expect(await photo()).toBeNull()
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [maya.userId, coach.userId])
    expect(await photo()).toBeNull()
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    expect(await photo()).toBeNull()
    await db.query(`DELETE FROM provider_blocks`)
    expect(await photo()).toBe('/uploads/maya.png')
  })

  it('fails closed for the provider’s photo when the provider is deleted, unconfirmed, or blocked either way', async () => {
    const { coach, lesson, avatar } = await world()
    const maya = await makeUser('Maya Chen')
    const sessionId = await lesson()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await startSession(sessionId)
    await avatar(coach.userId, 'alex')
    const photo = async () => (await ledger(maya)).pending[0].photoUrl
    expect(await photo()).toBe('/uploads/alex.png')
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [coach.userId])
    expect(await photo()).toBeNull()
    await db.query(`UPDATE users SET deleted_at = NULL WHERE id = $1`, [coach.userId])
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [coach.userId])
    expect(await photo()).toBeNull()
    await db.query(`UPDATE users SET adult_confirmed_at = now() WHERE id = $1`, [coach.userId])
    expect(await photo()).toBe('/uploads/alex.png')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [maya.userId, coach.userId])
    expect(await photo()).toBeNull()
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    expect(await photo()).toBeNull()
  })

  it('a parent who is also directly an active client of this coach shows their own photo, never the child’s', async () => {
    const { coach, lesson, avatar } = await world()
    const dave = await makeUser('Dave Kim')
    await as(dave)('bookings.create', { sessionId: await lesson(), method: 'venmo' })
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const kidSession = await lesson(6)
    await as(dave)('bookings.create', { sessionId: kidSession, playerIds: [noah], method: 'venmo' })
    await startSession(kidSession)
    await avatar(dave.userId, 'dave')
    await db.query(`UPDATE players SET avatar_url = '/api/photos/noah' WHERE id = $1`, [noah])
    const rows = (await ledger(coach)).pending.filter((r) => r.person === 'Dave')
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.photoUrl).toBe('/uploads/dave.png')
    expect(JSON.stringify(rows)).not.toContain('noah.png')
    expect(JSON.stringify(rows)).not.toContain('/api/photos/noah')
  })

  it('writes the occurrence as weekday, month and day, with a date-only first day that no zone can shift', () => {
    const none = { startsAt: null, timezone: null, firstDay: null }
    expect(occurrenceDate({ ...none, firstDay: '2026-12-21' }, new Date('2026-01-01T00:00:00Z'), 'America/Los_Angeles')).toBe('Mon, Dec 21')
    expect(occurrenceDate({ ...none, firstDay: '2026-12-21' }, new Date('2026-01-01T00:00:00Z'), 'Pacific/Kiritimati')).toBe('Mon, Dec 21')
    expect(occurrenceDate({ startsAt: new Date('2026-12-05T04:00:00Z'), timezone: 'America/Los_Angeles', firstDay: null }, new Date(0), 'UTC')).toBe('Fri, Dec 4')
    expect(occurrenceDate({ startsAt: new Date('2026-12-05T18:00:00Z'), timezone: 'America/Los_Angeles', firstDay: null }, new Date(0), 'UTC')).toBe('Sat, Dec 5')
  })

  it('uses the true payment date in the ledger’s own viewer zone when a row has no occurrence, across the midnight boundary', () => {
    const none = { startsAt: null, timezone: null, firstDay: null }
    const paid = new Date('2026-12-05T03:30:00Z')
    expect(occurrenceDate(none, paid, 'America/Los_Angeles')).toBe('Fri, Dec 4')
    expect(occurrenceDate(none, paid, 'UTC')).toBe('Sat, Dec 5')
    expect(occurrenceDate(none, paid, 'Asia/Tokyo')).toBe('Sat, Dec 5')
  })

  it('every Pending row of an adult payer carries a real photo path the Avatar will render, with initials as the only other outcome', async () => {
    const { coach, avatar } = await world()
    const open = (await makeSeries(coach, { title: 'Fremont Open', kind: 'group', capacity: 8, audience: 'all', methods: ['cash'], priceCents: 3000, startDate: daysFromToday(5), startTime: '10:00', repeatWeekdays: null })).sessionIds[0]
    const names = ['Maya Chen', 'Ken Ito', 'Sam Lee', 'Sarah Park', 'Dave Kim']
    const people = await Promise.all(names.map((name) => makeUser(name)))
    for (const [i, person] of people.entries()) {
      await as(person)('bookings.create', { sessionId: open, method: 'cash' })
      await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [person.userId, `/api/photos/pho_${String(i).repeat(32).slice(0, 32).replace(/[^0-9a-f]/g, 'a')}`])
    }
    await startSession(open)
    await avatar(coach.userId, 'alex')
    const rows = (await ledger(coach)).pending
    expect(rows.map((r) => r.person).sort()).toEqual(['Dave', 'Ken', 'Maya', 'Sam', 'Sarah'])
    for (const row of rows) {
      expect(row.what).toBe('Fremont Open')
      expect(row.photoUrl).toMatch(/^\/api\/photos\/pho_[0-9a-f]{32}$/)
    }
    expect(new Set(rows.map((r) => r.photoUrl)).size).toBe(5)
  })

  it('the coach’s completed card-refund row is a debit written with U+2212 in the payload itself', async () => {
    const { coach } = await world()
    const maya = await makeUser('Sarah Park')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Open doubles', kind: 'private', capacity: 1, audience: 'all', methods: ['card'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5), startTime: '09:00', repeatWeekdays: null })
    const booked = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(booked.checkoutUrl)
    await as(coach)('bookings.cancel', { bookingId: booked.booking.id })
    const refund = (await ledger(coach)).completed.flatMap((m) => m.rows).find((r) => r.state === 'refunded')!
    expect(refund).toMatchObject({ side: 'receive', person: 'Sarah', method: 'card', label: 'Refunded' })
    expect([...refund.amountText].map((c) => c.codePointAt(0))).toEqual([0x2212, 0x24, 0x34, 0x30])
    expect(refund.amountText).not.toContain('-')
    const payer = (await ledger(maya)).completed.flatMap((m) => m.rows).find((r) => r.state === 'refunded')!
    expect(payer.amountText.startsWith('+')).toBe(true)
  })
})

