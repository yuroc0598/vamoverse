import { createHmac } from 'crypto'
import { secret } from '../config'

const LENGTH = 22

export const GUEST_FIND_BOUNDARY = 'guest'

export function findBoundaryOf(authSessionKey: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`find-session:v1:${authSessionKey}`).digest('base64url').slice(0, LENGTH)
}
