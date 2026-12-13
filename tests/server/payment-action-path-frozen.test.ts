import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { CHAT_UPDATE_ACTIONS, type ChatUpdateKind } from '@/lib/format'
import { resolveUpdateButtons } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import {
  postDisputeUpdate, postPaymentReceivedUpdate, postPaymentRemindUpdate,
  postPaymentSentUpdate, postRefundUpdate,
} from '@/server/modules/bookings/booking-updates'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

// Frozen contract: payment update action paths are plain `/money` for every
// subject — old shipped clients match the path exactly. Web focus travels
// client-side only (moneyFocusHref from the additive ids).
const PAYMENT_KINDS: ChatUpdateKind[] = ['payment_remind', 'payment_sent', 'payment_received', 'dispute', 'refund']

describe('payment action paths stay plain /money (frozen for old clients)', () => {
  it('the static fallbacks carry plain /money (dispute carries no action)', () => {
    for (const kind of PAYMENT_KINDS) {
      if (kind === 'dispute') expect(CHAT_UPDATE_ACTIONS[kind]).toBeUndefined()
      else expect(CHAT_UPDATE_ACTIONS[kind]?.path).toBe('/money')
    }
  })

  it('the resolver returns plain /money for booking, registration and absent subjects', async () => {
    for (const kind of PAYMENT_KINDS) {
      for (const [subjectType, subjectId] of [['booking', 'bkg_frozen1'], ['registration', 'reg_frozen1'], [null, null]] as const) {
        const buttons = await resolveUpdateButtons(db, kind, subjectType, subjectId, 'msg_frozen')
        // dispute has no action entry (null); every other payment kind resolves plain /money.
        expect(buttons.action?.path ?? null, `${kind}/${subjectType}`).toBe(kind === 'dispute' ? null : '/money')
      }
    }
  })

  it('posted booking updates read back plain /money paths', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const kidId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    const { sessionIds: [juniorSession] } = await makeSeries(coach, { kind: 'private', capacity: 1, title: 'Private lesson', audience: 'juniors' })
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const juniorThread = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const juniorBooked = await as(dave)('bookings.create', { sessionId: juniorSession, playerIds: [kidId], method: 'venmo' }) as unknown as { booking: { id: string } }
    const [juniorSess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [juniorSession])
    const lite = { id: juniorBooked.booking.id, providerId: coach.providerId, playerId: kidId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const sess = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: juniorSess.startsAt, timezone: juniorSess.timezone }
    await postPaymentRemindUpdate(db, lite, sess, 9000, 't1', 'Dave Kim')
    await postPaymentSentUpdate(db, lite, sess, 9000, 'venmo')
    await postPaymentReceivedUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', title: 'Private lesson' }, 9000)
    await postDisputeUpdate(db, lite, sess, 9000, 't1', 'Dave Kim')
    await postRefundUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', startsAt: juniorSess.startsAt, timezone: juniorSess.timezone }, 9000, 't1')
    const seen = ((await as(dave)('messages.read', { threadId: juniorThread })) as unknown as { messages: { update: { kind: string; action: { label: string; path: string | null } } | null }[] })
      .messages.map((m) => m.update).filter((u): u is NonNullable<typeof u> => Boolean(u))
    expect(seen.length).toBeGreaterThan(0)
    for (const u of seen) {
      if (u.action && (PAYMENT_KINDS as string[]).includes(u.kind)) expect(u.action.path, u.kind).toBe('/money')
    }
  })
})
