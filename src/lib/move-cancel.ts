import { withFrom } from '@/lib/back'
import type { MoveBooking, MoveCard, MovePlayer } from '@/lib/moves-api'

export const stillOn = (booking: MoveBooking): boolean => Boolean(booking.registrationId) || booking.state === 'booked'

export function mayComeOff(card: MoveCard, now?: number): MovePlayer[] {
  if (card.state !== 'applied' || card.appliedBy !== 'move_now') return []
  const booked = new Set(card.dates
    .filter((date) => now === undefined || new Date(date.new.startsAt).getTime() > now)
    .flatMap((date) => date.bookings.filter(stillOn).map((one) => one.playerId)))
  return card.players.filter((one) => booked.has(one.playerId) && (one.answer === 'seen' || (one.answer === 'told' && one.allowed.includes('cant_make_it'))))
}

export function ownBookingLink(card: MoveCard, { playerId, returnTo, token, now }: { playerId: string | null; returnTo: string; token: string | null; now?: number }): { href: string; booked: boolean } | null {
  const cameFrom = returnTo.split(/[?#]/)[0]
  const spots = card.dates.flatMap((date) => date.bookings
    .filter((one) => (one.bookingId || one.registrationId) && (!playerId || one.playerId === playerId))
    .map((one) => ({
      path: one.bookingId ? `/b/${one.bookingId}` : `/r/${one.registrationId}`,
      day: one.bookingId ? null : date.dayId,
      booked: stillOn(one),
      ahead: now === undefined || new Date(date.new.startsAt).getTime() > now,
    })))
  const booked = spots.filter((one) => one.booked)
  const spot = booked.find((one) => one.path === cameFrom) ?? booked.find((one) => one.ahead) ?? booked[0] ?? spots.find((one) => one.path === cameFrom) ?? spots[0]
  if (!spot) return null
  const query = new URLSearchParams({ ...(spot.booked ? { ask: 'cancel' } : {}), ...(spot.day ? { day: spot.day } : {}), ...(token ? { t: token } : {}) }).toString()
  const href = query ? `${spot.path}?${query}` : spot.path
  return { href: `${spot.path === cameFrom ? href : withFrom(href, returnTo)}${spot.booked ? '#cancel' : ''}`, booked: spot.booked }
}
