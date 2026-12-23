import { createHmac } from 'node:crypto'
import { internalSecret } from './config'

export const VISITOR_HEADER = 'x-vamo-visitor'

export function signedVisitor(headers: Headers): string {
  const ip = headers.get('x-real-ip') || headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || '-'
  const visitor = `${ip} ${headers.get('x-forwarded-host') || headers.get('host') || '-'}`
  return `${visitor} ${createHmac('sha256', internalSecret()).update(visitor).digest('hex')}`
}
