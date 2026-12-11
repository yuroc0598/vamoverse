import { z } from 'zod'
import type { Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { requireManagedPlayer } from '../users/players'
import { suggestedMethod } from '../bookings/invite-texts'
import { MAX_ORDER_PLAYERS } from '../payments/orders'
import { getPayHow, payOptionsFor } from '../payments/payhow'
import { getEventRow } from './events'
import { listOptions } from './views'

export const campQuoteInput = z.object({
  eventId: z.string(),
  optionId: z.string(),
  playerIds: z.array(z.string()).min(1).max(MAX_ORDER_PLAYERS),
})

export async function campQuote(db: Db, actor: Actor, input: z.output<typeof campQuoteInput>) {
  const event = await getEventRow(db, input.eventId)
  if (!event) throw fail.notFound('Event')
  const option = (await listOptions(db, event)).find((o) => o.id === input.optionId)
  if (!option) throw fail.notFound('Option')
  for (const playerId of input.playerIds) await requireManagedPlayer(db, actor, playerId)
  const priceCents = option.currentPriceCents * input.playerIds.length
  const how = await getPayHow(db, event.creatorProviderId)
  const methods = how.methodChoices.filter((c) => c.allowed && event.methods.includes(c.value)).map((c) => c.value)
  const takesCards = how.methodChoices.some((c) => c.value === 'card' && c.allowed) && event.methods.includes('card')
  return {
    event: { id: event.id, title: event.title },
    option: { id: option.id, label: option.label, priceCents: option.currentPriceCents },
    playerCount: input.playerIds.length,
    payOptions: payOptionsFor({ priceCents, methods, takesCards }),
    suggestedMethod: await suggestedMethod(db, { userId: actor.userId, providerId: event.creatorProviderId }, methods),
    payHow: how,
  }
}
