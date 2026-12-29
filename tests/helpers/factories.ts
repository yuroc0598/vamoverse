import { daysFromToday } from './days'
import { seed, type SeedActor } from './seed'

export type Actor = SeedActor
export type ProviderActor = SeedActor & { providerId: string }

let counter = 0

const newHex = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

export async function makeUser(name = 'Player', opts: { onboard?: boolean; verified?: boolean } = {}): Promise<Actor> {
  const n = ++counter
  const id = `usr_${newHex()}`
  let actor = (await seed('ensureActor', { id, email: `${name.toLowerCase().replace(/\W/g, '')}${n}@example.com`, name })) as Actor
  if (opts.verified !== false) actor = await verifyMobile(actor, `+1415555${String(n).padStart(4, '0')}`)
  if (opts.onboard === false) return actor
  const done = (await seed('onboard', {
    userId: actor.userId,
    data: { displayName: name, adult: true, playsTennis: true, level: { tier: 'intermediate' } },
  })) as { actor: Actor }
  return done.actor
}

export async function makeProvider(name = 'Coach Alex', opts: { coaching?: boolean; hitting?: boolean; paySetUp?: boolean } = {}): Promise<ProviderActor> {
  const user = await makeUser(name, { onboard: false })
  const done = (await seed('onboard', {
    userId: user.userId,
    data: {
      displayName: name,
      adult: true,
      offersCoaching: opts.coaching ?? true,
      offersHitting: opts.hitting ?? false,
      playsTennis: false,
    },
  })) as unknown as { actor: ProviderActor }
  if (opts.paySetUp !== false)
    await seed('sql', { query: `UPDATE providers SET pay_setup_at = now() WHERE user_id = $1`, params: [user.userId] })
  return done.actor
}

export async function loadActor(userId: string): Promise<Actor> {
  return (await seed('loadActor', { userId })) as Actor
}

export async function verifyMobile(actor: Actor, phone: string): Promise<Actor> {
  await seed('sql', {
    query: `UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = COALESCE(password_set_at, now()) WHERE id = $1`,
    params: [actor.userId, phone],
  })
  return (await seed('loadActor', { userId: actor.userId })) as Actor
}

export async function connectPayouts(provider: ProviderActor): Promise<void> {
  await seed('payoutsReady', { providerId: provider.providerId })
}

export async function payCheckout(checkoutUrl: string | null): Promise<void> {
  const id = new URL(checkoutUrl!).searchParams.get('id')!
  await seed('payCheckout', { paymentId: id })
}

export async function makeSeries(provider: ProviderActor, overrides: Record<string, unknown> = {}) {
  const out = (await seed('makeSeries', {
    providerId: provider.providerId,
    userId: provider.userId,
    offering: {
      kind: 'group',
      title: 'Clinic',
      capacity: 2,
      priceCents: 0,
      methods: [],
      startDate: inDays(2),
      startTime: '18:00',
      durationMinutes: 60,
      allowOverlap: true,
      holidays: 'keep',
      ...overrides,
    },
  })) as { offering: { id: string }; sessionIds: string[] }
  return { offering: out.offering, sessionIds: out.sessionIds }
}

export async function forceBooking(sessionId: string, player: Actor): Promise<string> {
  const id = `bkg_${newHex()}`
  await seed('sql', {
    query: `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, card_timing, price_cents)
     SELECT $1, s.id, s.offering_id, s.provider_id, $3, $4, $5, 'confirmed', o.pay_methods[1], CASE WHEN o.pay_methods[1] = 'card' THEN o.card_timing END, s.price_cents
     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $2`,
    params: [id, sessionId, player.playerId, player.displayName, player.userId],
  })
  return id
}

export async function moveSessionSoon(sessionId: string, hours = 2): Promise<void> {
  await seed('sql', {
    query: `UPDATE sessions SET starts_at = now() + make_interval(hours => $2), ends_at = now() + make_interval(hours => $2) + interval '1 hour' WHERE id = $1`,
    params: [sessionId, hours],
  })
}

export async function startSession(sessionId: string, hoursAgo = 1): Promise<void> {
  await seed('sql', {
    query: `UPDATE sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2) + interval '1 hour' WHERE id = $1`,
    params: [sessionId, hoursAgo],
  })
}

export async function verifySafety(provider: ProviderActor): Promise<void> {
  await seed('sql', { query: `UPDATE providers SET safety_status = 'verified' WHERE id = $1`, params: [provider.providerId] })
}

export const inDays = (days: number): string => daysFromToday(days)

export async function openPayWindow(sessionId: string): Promise<void> {
  await seed('sql', {
    query: `UPDATE providers SET cancel_window_hours = 168, late_cancel_fee_pct = 0 WHERE id = (SELECT provider_id FROM sessions WHERE id = $1)`,
    params: [sessionId],
  })
}

export async function inviteCode(provider: ProviderActor): Promise<string> {
  const [row] = (await seed('sql', { query: `SELECT invite_code AS code FROM providers WHERE id = $1`, params: [provider.providerId] })) as {
    code: string
  }[]
  return row.code
}
