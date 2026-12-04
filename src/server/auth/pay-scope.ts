import { createHmac } from 'crypto'
import { PAY_SCOPE_SHAPE } from '@/lib/pay-scope'
import { secret } from '../config'

export function payScopeOf(authSessionKey: string, userId: string, bookingId: string): string {
  const digest = createHmac('sha256', secret('LINK_SECRET')).update(JSON.stringify(['pay-card', 1, authSessionKey, userId, bookingId])).digest()
  const marker = digest.subarray(0, 16).toString('base64url')
  if (!PAY_SCOPE_SHAPE.test(marker)) throw new Error('pay scope marker has an unexpected shape')
  return marker
}
