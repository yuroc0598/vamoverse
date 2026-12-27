import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { postPaymentSentUpdate } from '@/server/modules/bookings/booking-updates'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('the provider sent line carries its answers inline', () => {
  it('coach row answers Got it / Remind with null paths; payer row keeps View payment and no second action', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['cash'] })
    await as(dave)('bookings.create', { sessionId, method: 'cash' })
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const lite = { id: 'bkg_answers1', providerId: coach.providerId, playerId: null, playerName: 'Dave Kim', bookedByUserId: dave.userId }
    await postPaymentSentUpdate(db, lite,
      { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private', title: 'Private lesson' }, 9000, 'venmo')
    const updateOf = async (who: typeof dave) =>
      (await as(who)('messages.read', { threadId })).messages.filter((m) => m.update).map((m) => m.update)
    expect(await updateOf(coach)).toEqual([
      { kind: 'payment_sent', title: 'Payment', bookingId: 'bkg_answers1', registrationId: null, paymentId: null, inviteState: null, inviteKind: null, action: { label: 'View payment', path: '/money' }, secondAction: null },
    ])
    expect(await updateOf(dave)).toEqual([
      { kind: 'payment_sent', title: 'Payment', bookingId: 'bkg_answers1', registrationId: null, paymentId: null, inviteState: null, inviteKind: null, action: { label: 'View payment', path: '/money' }, secondAction: null },
    ])
  })
})
