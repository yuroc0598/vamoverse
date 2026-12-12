import { db } from '../src/server/db'
import { runAs } from '../src/server/commands/run'
import type { ProviderActor } from '../src/server/commands/define'
import { loadActor } from '../src/server/modules/users/accounts'
import { assertCalendarFixtureEnv, seedWinterJuniorCamp } from './calendar-fixture'

// 6.6 event-details (E-frame) seed states: paid/unpaid rosters on the Dec 1 JD
// and Dec 9 clinic sessions, a full Dec 5 Saturday Match Play with a waitlist,
// full 2-player groups, and the Winter Junior Camp base. Invited registrations
// come from the E13 Invite action (not seeded); the mock has no free group.
// Idempotent: every row is existence-checked, so a rerun writes nothing.

type Coach = ReturnType<typeof runAs>

const ADULT_EMAIL: Record<string, string> = {
  maya: 'maya@demo.vamoverse.app',
  sam: 'sam@demo.vamoverse.app',
  dave: 'dave@demo.vamoverse.app',
}
const adultEmail = (key: string) => ADULT_EMAIL[key] ?? `${key}.calendar@demo.vamoverse.app`

const KID_GUARDIAN: Record<string, string> = {
  noah: 'dave', leo: 'dave', ava: 'sarah', ethan: 'ken', ben: 'ken', lily: 'nina',
  ryan: 'dana', max: 'dana', zoe: 'jin', mia: 'rosa', chloe: 'amy',
}
const KID_NAME: Record<string, string> = {
  noah: 'Noah Kim', leo: 'Leo Kim', ava: 'Ava Patel', ethan: 'Ethan Ito', ben: 'Ben Ito',
  lily: 'Lily Shah', ryan: 'Ryan Cole', max: 'Max Cole', zoe: 'Zoe Park', mia: 'Mia Lopez', chloe: 'Chloe Wu',
}

const actorByEmail = async (email: string) => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  if (!u) throw new Error(`Event-details fixture stopped: ${email} is missing.`)
  const actor = await loadActor(db, u.id)
  if (!actor) throw new Error(`Event-details fixture stopped: no actor for ${email}.`)
  return actor
}

const playerIdOf = async (guardianUserId: string, displayName: string): Promise<string> => {
  const [kid] = await db.query<{ id: string }>(
    `SELECT id FROM players WHERE guardian_user_id = $1 AND display_name = $2 AND removed_at IS NULL`,
    [guardianUserId, displayName])
  if (!kid) throw new Error(`Event-details fixture stopped: player ${displayName} is missing.`)
  return kid.id
}

const sessionOn = async (offeringTitle: string, date: string, time?: string): Promise<string> => {
  const [row] = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE o.title = $1 AND to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') = $2
       AND ($3::text IS NULL OR to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') = $3)
       AND s.status = 'scheduled'`,
    [offeringTitle, date, time ?? null])
  if (!row) throw new Error(`Event-details fixture stopped: no scheduled ${offeringTitle} session on ${date}.`)
  return row.id
}

const bookingOf = async (sessionId: string, playerId: string | null, userId: string) => {
  const [row] = playerId
    ? await db.query<{ id: string; status: string }>(
      `SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2 AND status <> 'cancelled'`,
      [sessionId, playerId])
    : await db.query<{ id: string; status: string }>(
      `SELECT b.id, b.status FROM bookings b JOIN players p ON p.id = b.player_id
       WHERE b.session_id = $1 AND p.user_id = $2 AND b.status <> 'cancelled'`,
      [sessionId, userId])
  return row ?? null
}

const ensurePayment = async (coach: Coach, bookingId: string, status: string, unpaid: boolean): Promise<void> => {
  if (unpaid || status !== 'confirmed') return
  const [row] = await db.query<{ ps: string }>(`SELECT payment_status AS ps FROM bookings WHERE id = $1`, [bookingId])
  if (row?.ps !== 'paid' && row?.ps !== 'paid_external') {
    await coach('bookings.markPaid', { bookingId, method: 'venmo' })
  }
}

const book = async (coach: Coach, sessionId: string, who: string, unpaid: boolean): Promise<string> => {
  const kidGuardian = KID_GUARDIAN[who]
  const actor = kidGuardian
    ? await actorByEmail(adultEmail(kidGuardian))
    : await actorByEmail(adultEmail(who))
  const playerId = kidGuardian ? await playerIdOf(actor.userId, KID_NAME[who]) : null
  const existing = await bookingOf(sessionId, playerId, actor.userId)
  if (existing) {
    await ensurePayment(coach, existing.id, existing.status, unpaid)
    return existing.id
  }
  const done = await runAs(actor)('bookings.create', {
    sessionId, ...(playerId ? { playerIds: [playerId] } : {}), method: 'venmo',
  }) as unknown as { booking: { id: string; status: string } }
  await ensurePayment(coach, done.booking.id, done.booking.status, unpaid)
  return done.booking.id
}

export interface EventDetailsSeed {
  clinic: string
  jd: string
  match: string
  waitlisted: string[]
}

export async function seedEventDetailsStates(): Promise<EventDetailsSeed> {
  assertCalendarFixtureEnv()
  const [a] = await db.query<{ userId: string }>(
    `SELECT u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id
     WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
  if (!a) throw new Error('Event-details fixture stopped: the stock coach alex@demo.vamoverse.app is missing.')
  const alex = (await loadActor(db, a.userId)) as ProviderActor
  const coach = runAs(alex)

  await seedWinterJuniorCamp()

  const clinic = await sessionOn('3.5 Doubles Clinic', '2026-12-09')
  for (const [who, unpaid] of [['maya', false], ['sarah', false], ['ken', false], ['tina', false], ['omar', true], ['grace', false]] as const) {
    await book(coach, clinic, who, unpaid)
  }

  const jd = await sessionOn('Junior Development (10–14)', '2026-12-01')
  for (const [who, unpaid] of [['noah', false], ['ava', true], ['ethan', false], ['lily', false], ['ryan', false], ['zoe', false]] as const) {
    await book(coach, jd, who, unpaid)
  }

  const match = await sessionOn('Saturday Match Play', '2026-12-05')
  for (const who of ['jon', 'ana', 'raj', 'li', 'eve', 'tim', 'sue', 'grace']) {
    await book(coach, match, who, false)
  }
  const waitlisted: string[] = []
  for (const who of ['kate', 'maya']) {
    const id = await book(coach, match, who, true)
    const [row] = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [id])
    if (row.status !== 'waitlisted') {
      throw new Error(`Event-details fixture stopped: ${who} is ${row.status}, not waitlisted (Match Play is not full).`)
    }
    waitlisted.push(id)
  }

  for (const [title, date, time] of [['Group lesson', '2026-12-03', '18:00'], ['Group lesson', '2026-12-05', '14:00']] as const) {
    const sessionId = await sessionOn(title, date, time)
    const [count] = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM bookings WHERE session_id = $1 AND status <> 'cancelled'`, [sessionId])
    if (Number(count.n) !== 2) {
      throw new Error(`Event-details fixture stopped: ${title} on ${date} has ${count.n} bookings, not a full 2.`)
    }
  }

  return { clinic, jd, match, waitlisted }
}
