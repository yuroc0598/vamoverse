import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import type { Db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { cancelBooking } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const clinic = async (day: number, title: string) => (await makeSeries(coach, { title, capacity: 4, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(day), startTime: '09:00', repeatWeekdays: null })).sessionIds[0]
  const [far, near] = [await clinic(5, 'Far clinic'), await clinic(6, 'Near clinic')]
  await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [near])
  const maya = await makeUser('Maya Chen')
  const bookingId = (await as(maya)('bookings.create', { sessionId: far, method: 'venmo' })).booking.id
  return { coach, maya, far, near, bookingId }
}

const BOOKING_READ = /^SELECT [\s\S]* FROM bookings b WHERE b\.id = \$1$/

function movedAfterFirstRead(t: Db, bookingId: string, target: string, log: { text: string; params: unknown[] | undefined }[] = []): Db {
  let injected = false
  return {
    query: (async (text: string, params?: unknown[]) => {
      log.push({ text, params })
      const rows = await t.query(text, params as never)
      if (!injected && BOOKING_READ.test(text) && params?.[0] === bookingId) {
        injected = true
        await t.query(`UPDATE bookings SET session_id = $2, offering_id = (SELECT offering_id FROM sessions WHERE id = $2), updated_at = now() WHERE id = $1`, [bookingId, target])
      }
      return rows
    }) as Db['query'],
  }
}

describe('lockBooking returns the session the booking is in now', () => {
  it('a move that lands after the first read does not leave the cancel on the old session: it is a late cancel by the current lesson time', async () => {
    const { bookingId, near } = await world()
    const done = await tx((t) => cancelBooking(movedAfterFirstRead(t, bookingId, near), bookingId, { byProvider: false }))
    expect(done.booking.sessionId).toBe(near)
    expect(done.terms.newStatus).toBe('late_cancelled')
    expect((await db.query<{ status: string; session_id: string }>(`SELECT status, session_id FROM bookings WHERE id = $1`, [bookingId]))[0]).toEqual({ status: 'late_cancelled', session_id: near })
  })

  it('locks in the existing order: provider advisory first, then the booking’s current session row, then the booking row, and takes no session after the booking row', async () => {
    const { bookingId, far, near } = await world()
    const log: { text: string; params: unknown[] | undefined }[] = []
    await tx((t) => cancelBooking(movedAfterFirstRead(t, bookingId, near, log), bookingId, { byProvider: false }))
    const at = (re: RegExp, from = 0) => log.findIndex((l, i) => i >= from && re.test(l.text))
    const advisory = at(/^SELECT pg_advisory_xact_lock\(hashtext\(\$1\)\)$/)
    const sessionAdvisory = at(/pg_advisory_xact_lock\(hashtext\(provider_id\)\) FROM sessions/)
    const sessionRow = at(/^SELECT 1 FROM sessions WHERE id = \$1 FOR UPDATE$/)
    const bookingRow = at(/FROM bookings b WHERE b\.id = \$1 FOR UPDATE$/)
    expect(advisory).toBeGreaterThan(-1)
    expect(advisory).toBeLessThan(sessionAdvisory)
    expect(sessionAdvisory).toBeLessThan(sessionRow)
    expect(sessionRow).toBeLessThan(bookingRow)
    expect(log[sessionRow].params).toEqual([near])
    expect(log[sessionRow].params).not.toEqual([far])
    expect(log.slice(bookingRow + 1).some((l) => /FROM sessions WHERE id = \$1 FOR UPDATE|pg_advisory_xact_lock/.test(l.text))).toBe(false)
  })

  it('uncontended cancel keeps today’s result: a booking that stays in its far session is a free cancel', async () => {
    const { bookingId } = await world()
    const done = await tx((t) => cancelBooking(t, bookingId, { byProvider: false }))
    expect(done.terms.newStatus).toBe('cancelled')
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]))[0].status).toBe('cancelled')
  })
})
