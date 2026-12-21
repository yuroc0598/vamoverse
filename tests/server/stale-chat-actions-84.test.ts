import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { newId } from '@/server/ids'
import { postUpdate } from '@/server/modules/messaging/updates'

beforeEach(resetDb)

type UpdateMsg = { update: { kind: string; action: { label: string } | null; secondAction: { label: string } | null } | null }

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const maya = await makeUser('Maya Chen')
  const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000 })
  const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'cash' }) as unknown as { booking: { id: string } }
  await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
  const direct = (await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }).threadId
  await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [direct])
  await postUpdate(db, { kind: 'booking_moved', eventKey: `booking_moved:${booking.id}:t1`, actor: 'coach',
    target: { direct: { providerId: coach.providerId, familyUserId: maya.userId } },
    params: { item: 'Private lesson', coach: 'Alex', from: '5 PM', to: '6 PM', day: 'Thu, Dec 3', date: ' Thu, Dec 3', mine: 'Your lesson' },
    subject: { type: 'booking', id: booking.id } })
  return { coach, maya, bookingId: booking.id, direct }
}

async function movedButtons(viewer: { userId: string }, threadId: string) {
  const r = await as(viewer as never)('messages.read', { threadId }) as unknown as { messages: UpdateMsg[] }
  const m = r.messages.find((x) => x.update?.kind === 'booking_moved')!
  expect(m).toBeTruthy()
  return { action: m.update!.action?.label ?? null, second: m.update!.secondAction?.label ?? null }
}

describe('Yurong #12,67: moved-lesson actions go stale on decline/cancel', () => {
  it('shows OK / Can\'t make it while the move is pending', async () => {
    const w = await world()
    expect(await movedButtons(w.maya, w.direct)).toEqual({ action: 'OK', second: 'Can\u2019t make it' })
  })

  it('drops the actions after the family declines (free cancel)', async () => {
    const w = await world()
    await as(w.maya)('bookings.declineChange', { bookingId: w.bookingId })
    expect(await movedButtons(w.maya, w.direct)).toEqual({ action: 'View booking', second: null })
  })

  it('drops the actions after the booking is cancelled', async () => {
    const w = await world()
    await as(w.maya)('bookings.cancel', { bookingId: w.bookingId })
    expect(await movedButtons(w.maya, w.direct)).toEqual({ action: 'View booking', second: null })
  })

  it('drops the actions after the family accepts', async () => {
    const w = await world()
    await as(w.maya)('bookings.acceptChange', { bookingId: w.bookingId })
    expect(await movedButtons(w.maya, w.direct)).toEqual({ action: 'View booking', second: null })
  })
})
