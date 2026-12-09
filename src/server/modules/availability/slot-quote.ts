import { fail } from '../../errors'
import { businessNow } from '../../business-clock'
import type { Db } from '../../db'
import type { Actor } from '../users/accounts'
import { suggestedMethod } from '../bookings/invite-texts'
import { creditBalance } from '../packages/packages'
import { getPaid, payOptionsFor, type PayOption } from '../payments/payhow'
import { readSlot } from './slot-token'

export interface SlotQuote {
  priceCents: number
  payOptions: PayOption[]
  suggestedMethod: string | null
  credits: number
  bookable: boolean
}

export async function slotQuote(db: Db, actor: Actor | null, slotToken: string, at?: Date | null): Promise<SlotQuote> {
  const claims = readSlot(slotToken)
  if (!claims) throw fail.conflict('That time was just taken. Pick another time.', { reason: 'time_unavailable', nextAvailableDate: null })
  const paid = await getPaid(db, claims.p)
  const methods = paid.methods.filter((m) => m.on).map((m) => m.method)
  const payOptions = payOptionsFor({ priceCents: claims.$, methods, cardTiming: methods.includes('card') ? 'at_booking' : null, takesCards: methods.includes('card') })
  return {
    priceCents: claims.$,
    payOptions,
    suggestedMethod: actor ? await suggestedMethod(db, { userId: actor.userId, providerId: claims.p }, payOptions.map((o) => o.method)) : null,
    credits: actor && claims.$ > 0 ? await creditBalance(db, actor.userId, claims.p, { kind: claims.r, durationMinutes: claims.m }) : 0,
    bookable: new Date(claims.s).getTime() > (at ?? businessNow()).getTime(),
  }
}
