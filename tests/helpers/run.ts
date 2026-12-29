import { call, connect, type Answer, type Operation, type Wish, type Wished } from '@/lib/api'
import type { Actor as SeedActor } from './factories'
import { seed } from './seed'

const sessions = new Map<string, Promise<string>>()

function sessionFor(userId: string): Promise<string> {
  let found = sessions.get(userId)
  if (!found) {
    found = seed('session', { userId, kind: 'app' }).then((made) => (made as { token: string }).token)
    sessions.set(userId, found)
  }
  return found
}

let api: ReturnType<typeof connect> | undefined

async function callAs<F extends Operation>(actor: SeedActor | null, operation: F, wish: Wish<F> | undefined): Promise<Answer<F>> {
  api ??= connect(process.env.API_URL ?? '')
  const headers: Record<string, string> = { 'Sec-Fetch-Site': 'same-origin', 'Idempotency-Key': crypto.randomUUID() }
  if (actor) headers.Authorization = `Bearer ${await sessionFor(actor.userId)}`
  return call(operation, wish, api, headers)
}

export function clearActorSessions(): void {
  sessions.clear()
}

export const as = (actor: SeedActor | null) => <F extends Operation>(operation: F, ...[wish]: Wished<F>) => callAs(actor, operation, wish)
