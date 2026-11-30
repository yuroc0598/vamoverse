import { createHmac, timingSafeEqual } from 'crypto'
import { appUrl, secret } from '../../config'

function sign(bookingId: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`booking:${bookingId}`).digest('base64url').slice(0, 32)
}

export const bookingToken = (bookingId: string) => sign(bookingId)

export function bookingPath(bookingId: string): string {
  return `/b/${bookingId}?t=${sign(bookingId)}`
}

export function bookingUrl(bookingId: string): string {
  return `${appUrl()}${bookingPath(bookingId)}`
}

export function verifyBookingToken(bookingId: string, token: string | null | undefined): boolean {
  if (!token) return false
  const a = Buffer.from(token)
  const b = Buffer.from(sign(bookingId))
  return a.length === b.length && timingSafeEqual(a, b)
}
