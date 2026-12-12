import { MESSAGE_COPY } from '@/lib/format'
import { maybeOne, tx } from '../../db'
import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import { eitherBlocked } from '../clients/blocks'
import { isConnected } from '../connections/connections'
import { directThread } from '../messaging/messages'
import type { Actor } from '../users/accounts'
import { lockBooking } from './engine'

const noAdult = () => fail.conflict(MESSAGE_COPY.noReachableAdult, { reason: 'no_reachable_adult' })

export async function startForBooking(actor: Actor, bookingId: string): Promise<string> {
  const { providerId, userId } = actor
  if (!providerId) throw fail.forbidden()
  return tx(async (t) => {
    const { booking, session } = await lockBooking(t, bookingId, providerId)
    if (booking.providerId !== providerId || session.providerId !== providerId ||
        session.providerUserId !== userId || booking.offeringId !== session.offeringId) throw fail.notFound('Request')
    if (booking.status !== 'requested' || session.status !== 'scheduled' || session.offeringStatus !== 'active' || new Date(session.startsAt).getTime() <= businessNow().getTime()) {
      throw fail.conflict(MESSAGE_COPY.requestNotPending, { reason: 'request_not_pending' })
    }
    if (session.kind !== 'hitting' || booking.priceCents <= 0 || session.priceCents <= 0) {
      throw fail.badRequest(MESSAGE_COPY.requestNotHitting, { reason: 'not_a_hitting_request' })
    }
    const provider = await maybeOne(t,
      `SELECT 1 FROM providers pr JOIN users u ON u.id = pr.user_id AND u.deleted_at IS NULL
       WHERE pr.id = $1 AND pr.user_id = $2 AND pr.offers_hitting`, [providerId, userId])
    if (!provider) throw fail.forbidden()
    if (booking.bookedByUserId === userId) throw noAdult()

    const adult = await maybeOne<{ id: string }>(t,
      `SELECT u.id FROM users u
       JOIN players p ON p.id = $2 AND p.removed_at IS NULL
       JOIN clients c ON c.provider_id = $3 AND c.player_id = p.id AND c.status = 'active'
       WHERE u.id = $1 AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL
         AND (p.user_id = u.id OR (p.guardian_user_id = u.id AND EXISTS (
           SELECT 1 FROM guardian_consents g WHERE g.player_id = p.id AND g.guardian_user_id = u.id AND g.revoked_at IS NULL
         )))`, [booking.bookedByUserId, booking.playerId, providerId])
    if (!adult) throw noAdult()
    if (await eitherBlocked(t, userId, adult.id)) throw fail.forbidden(MESSAGE_COPY.pairBlocked, { reason: 'blocked_pair' })
    if (!(await isConnected(t, userId, adult.id))) throw noAdult()
    return directThread(t, providerId, adult.id)
  })
}
