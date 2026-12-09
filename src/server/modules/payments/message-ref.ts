import { createHmac, timingSafeEqual } from 'crypto'
import { secret } from '../../config'

// A short-lived reference to one exact ledger row for one viewer. It carries the row id and the page the row was read from, never a person id;
// the target is derived again, from the viewer's own authorized ledger, when the reference is used.
export const MESSAGE_REF_TTL_MS = 20 * 60_000

export interface MessageRefClaim {
  viewer: string
  rowId: string
  before: string | null
  timezone: string
}

const sign = (body: string) => createHmac('sha256', secret('AUTH_SECRET')).update(`money-message-ref:v1:${body}`).digest('base64url')

export function issueMessageRef(claim: MessageRefClaim, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ v: 1, u: claim.viewer, r: claim.rowId, b: claim.before, z: claim.timezone, e: now + MESSAGE_REF_TTL_MS })).toString('base64url')
  return `${body}.${sign(body)}`
}

export type MessageRefCheck = { kind: 'ok'; claim: MessageRefClaim } | { kind: 'expired' } | { kind: 'invalid' }

export function checkMessageRef(ref: string, viewer: string, now = Date.now()): MessageRefCheck {
  const [body, mac, extra] = ref.split('.')
  if (!body || !mac || extra !== undefined) return { kind: 'invalid' }
  const expected = Buffer.from(sign(body))
  const given = Buffer.from(mac)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { kind: 'invalid' }
  let parsed: { v?: unknown; u?: unknown; r?: unknown; b?: unknown; z?: unknown; e?: unknown }
  try { parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { return { kind: 'invalid' } }
  if (parsed.v !== 1 || typeof parsed.u !== 'string' || typeof parsed.r !== 'string' || typeof parsed.z !== 'string' || typeof parsed.e !== 'number'
    || !(parsed.b === null || (typeof parsed.b === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(parsed.b)))) return { kind: 'invalid' }
  if (parsed.u !== viewer) return { kind: 'invalid' }
  if (parsed.e <= now) return { kind: 'expired' }
  return { kind: 'ok', claim: { viewer: parsed.u, rowId: parsed.r, before: parsed.b, timezone: parsed.z } }
}
