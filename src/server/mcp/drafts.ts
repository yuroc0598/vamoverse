import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface DraftClaim {
  threadId: string
  userId: string
  bodyHash: string
  exp: number
}

export type DraftVerdict =
  | { ok: true; claim: DraftClaim }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' | 'mismatch' }

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
const unb64url = (s: string) => Buffer.from(s, 'base64url').toString('utf8')

export const hashBody = (body: string) => createHash('sha256').update(body, 'utf8').digest('hex')

/** Signs a stateless draft token: HMAC-SHA256 over thread id + body hash + user id + expiry (default 30 min). */
export function signDraft(secret: string, draft: { threadId: string; userId: string; body: string }, ttlSeconds = 1800): string {
  const claim: DraftClaim = {
    threadId: draft.threadId,
    userId: draft.userId,
    bodyHash: hashBody(draft.body),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  }
  const payload = b64url(JSON.stringify(claim))
  const sig = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

/** Verifies a draft token against the expected thread, user and exact body. Never throws for malformed tokens. */
export function verifyDraft(
  secret: string,
  token: string,
  expected: { threadId: string; userId: string; body: string },
): DraftVerdict {
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed' }
  const [payload, sig] = parts
  const want = createHmac('sha256', secret).update(payload).digest()
  let got: Buffer
  try {
    got = Buffer.from(sig, 'base64url')
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (got.length !== want.length || !timingSafeEqual(got, want)) return { ok: false, reason: 'bad_signature' }
  let claim: DraftClaim
  try {
    claim = JSON.parse(unb64url(payload)) as DraftClaim
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (typeof claim.exp !== 'number' || typeof claim.threadId !== 'string' || typeof claim.userId !== 'string' || typeof claim.bodyHash !== 'string') {
    return { ok: false, reason: 'malformed' }
  }
  if (claim.exp <= Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired' }
  if (claim.threadId !== expected.threadId || claim.userId !== expected.userId || claim.bodyHash !== hashBody(expected.body)) {
    return { ok: false, reason: 'mismatch' }
  }
  return { ok: true, claim }
}
