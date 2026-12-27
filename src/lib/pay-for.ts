import type { PayFor } from '@/api/types.gen'

export type { PayFor }

export function paidNow<T extends { registrationId?: string | null; bookingId?: string | null }>(players: T[] | null | undefined, payFor: Pick<PayFor, 'ids'>): T[] {
  return (players ?? []).filter((player) => payFor.ids.includes(player.registrationId ?? player.bookingId ?? ''))
}

export function billBeyondRow(row: { ref: string; covers?: string[] | null }, payFor: Pick<PayFor, 'ids'>): boolean {
  const covered = row.covers ?? [row.ref]
  return payFor.ids.some((id) => !covered.includes(id))
}
