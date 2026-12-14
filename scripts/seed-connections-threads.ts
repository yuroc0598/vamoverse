import { runAs } from '../src/server/commands/run'
import { paymentsMode } from '../src/server/config'
import { businessNow, fixtureBusinessNow } from '../src/server/business-clock'
import { db } from '../src/server/db'
import { loadActor } from '../src/server/modules/users/accounts'
import { unreadCount } from '../src/server/modules/messaging/messages'
import { assertSelfPlayEnv } from './fixture-guard'

// Mirrors calendar-fixture's CALENDAR_FIXTURE_COACH / CALENDAR_FIXTURE_NOW.
// Kept local (not imported) so this module has no import cycle back into
// calendar-fixture, which imports this file for the composer wiring.
const FIXTURE_COACH = 'alex@demo.vamoverse.app'
const FIXTURE_NOW = '2026-12-01T00:25:00.000Z'

function assertThreadsEnv(env: NodeJS.ProcessEnv = process.env): void {
  assertSelfPlayEnv(env)
  if (paymentsMode() !== 'dev') throw new Error('Connection/thread fixture refused, nothing written: payments are not in dev mode.')
  if (fixtureBusinessNow()?.toISOString() !== FIXTURE_NOW) {
    throw new Error(`Connection/thread fixture refused, nothing written: VAMO_FIXTURE_BUSINESS_NOW must be ${FIXTURE_NOW}.`)
  }
}

const MAYA = 'maya@demo.vamoverse.app'
const LEE = 'lee@demo.vamoverse.app'

async function stockAlexIds(): Promise<{ providerId: string; userId: string }> {
  const [row] = await db.query<{ providerId: string; userId: string }>(
    `SELECT pr.id AS "providerId", u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE lower(u.email) = $1 AND u.phone = '+14155550101'`, [FIXTURE_COACH])
  if (!row) throw new Error('Connection/thread fixture refused, nothing written: the stock coach alex@demo.vamoverse.app is missing; run the stock seed first.')
  return row
}

async function userIdOf(email: string): Promise<string> {
  const [row] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  if (!row) throw new Error(`Connection/thread fixture stopped: ${email} is missing.`)
  return row.id
}

const REQUEST_NOTE = "Hi Alex! I'd love to join a weekend clinic with you."

export async function seedPendingConnectionRequest(): Promise<{ requestId: string; posted: boolean }> {
  assertThreadsEnv()
  const stock = await stockAlexIds()
  const leeId = await userIdOf(LEE)
  const [open] = await db.query<{ id: string }>(
    `SELECT id FROM connection_requests WHERE from_user_id = $1 AND to_user_id = $2 AND status IN ('pending', 'declined') AND created_at > $3::timestamptz`,
    [leeId, stock.userId, new Date(businessNow().getTime() - 30 * 86_400_000)])
  if (open) return { requestId: open.id, posted: false }
  const lee = (await loadActor(db, leeId))!
  const answered = await runAs(lee)('account.setLevel', { playsTennis: true, level: { ntrp: 3 } }) as { phoneVerified: boolean; next: string; needsRatingOrTier: boolean }
  if (!answered || !answered.phoneVerified || answered.next !== 'done' || answered.needsRatingOrTier) {
    throw new Error('Connection fixture stopped: Lee does not clear the command gate after the level step; nothing was sent.')
  }
  const sent = await runAs((await loadActor(db, leeId))!)('connections.request', { userId: stock.userId, note: REQUEST_NOTE }) as { state: string; requestId: string }
  if (sent.state !== 'sent' || !sent.requestId) throw new Error('Connection fixture stopped: Lee’s request to Alex did not report sent.')
  await db.query(`UPDATE connection_requests SET created_at = $2 WHERE id = $1`, [sent.requestId, businessNow()])
  return { requestId: sent.requestId, posted: true }
}

const DIRECT_SCRIPT: { email: string; body: string }[] = [
  { email: MAYA, body: "Hi Alex! Do you have room for one more in Wednesday's clinic?" },
  { email: FIXTURE_COACH, body: 'Hi Maya! Yes, one spot is left. See you Wednesday at 6.' },
  { email: MAYA, body: 'Perfect, see you then!' },
]

export async function seedMayaAlexDirectThread(): Promise<{ threadId: string; posted: number; alexUnread: number }> {
  assertThreadsEnv()
  const stock = await stockAlexIds()
  const mayaId = await userIdOf(MAYA)
  const maya = (await loadActor(db, mayaId))!
  let threadId: string
  try {
    threadId = (await runAs(maya)('messages.start', { providerId: stock.providerId }) as { threadId: string }).threadId
  } catch (error) {
    throw new Error(`Direct-thread fixture stopped: Maya cannot open Alex’s 1:1 (needs her clinic booking); nothing was sent. ${(error as Error).message}`)
  }
  const [kind] = await db.query<{ kind: string; provider: string | null }>(
    `SELECT kind, provider_id AS provider FROM conversations WHERE id = $1`, [threadId])
  if (!kind || kind.kind !== 'direct' || kind.provider !== stock.providerId) {
    throw new Error('Direct-thread fixture stopped: the opened thread is not the Maya–Alex 1:1.')
  }
  const have = new Set((await db.query<{ body: string }>(`SELECT body FROM messages WHERE conversation_id = $1`, [threadId])).map((m) => m.body))
  let posted = 0
  for (const line of DIRECT_SCRIPT) {
    if (have.has(line.body)) continue
    await runAs((await loadActor(db, await userIdOf(line.email)))!)('messages.send', { threadId, body: line.body })
    posted += 1
  }
  const [row] = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $2
     WHERE m.conversation_id = $1 AND m.kind = 'text' AND m.sender_user_id <> $2 AND m.created_at > COALESCE(cm.last_read_at, 'epoch')`,
    [threadId, stock.userId])
  return { threadId, posted, alexUnread: row.n }
}

export async function seedDirectUpdateStrip(): Promise<{ threadId: string; posted: number; kinds: string[] }> {
  assertThreadsEnv()
  const stock = await stockAlexIds()
  const mayaId = await userIdOf(MAYA)
  const maya = (await loadActor(db, mayaId))!
  const alex = (await loadActor(db, stock.userId))!
  const { threadId } = await runAs(maya)('messages.start', { providerId: stock.providerId }) as { threadId: string }
  const have = await db.query<{ kind: string }>(
    `SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId])
  if (have.length >= 3) return { threadId, posted: 0, kinds: have.map((r) => r.kind) }
  const [court] = await db.query<{ id: string }>(`SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at LIMIT 1`, [stock.providerId])
  const offer = { kind: 'private' as const, title: 'Private lesson', capacity: 1, priceCents: 5000, methods: ['cash'] as ('cash')[], audience: 'adults' as const, durationMinutes: 60 }
  const mk = async (date: string, time: string) => {
    const made = await runAs(alex)('offerings.create', { ...offer, startDate: date, startTime: time, ...(court ? { courtId: court.id } : {}) }) as { offering: { id: string } }
    const [s] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [made.offering.id])
    return s.id as string
  }
  const first = await mk('2026-12-05', '10:00')
  const b1 = await runAs(maya)('bookings.create', { sessionId: first, method: 'cash' }) as { booking: { id: string } }
  await runAs(alex)('sessions.move', { sessionId: first, startTime: '12:00' })
  const second = await mk('2026-12-06', '10:00')
  const b2 = await runAs(maya)('bookings.create', { sessionId: second, method: 'cash' }) as { booking: { id: string } }
  await runAs(alex)('sessions.cancel', { sessionId: second })
  // Historical strip: the actions read as an old thread (fixture today is Dec 1),
  // so stagger the strip's OWN updates across Nov 29-30 in action (id) order
  // instead of piling them onto fixture-now. Scoped to the two strip bookings so
  // the thread's payment_remind (todayCount/recap pin) is never re-stamped.
  // Fixed stamps: reruns converge on the same values.
  const STRIP_STAMPS = ['2026-11-29T18:05:00.000Z', '2026-11-29T20:05:00.000Z', '2026-11-30T18:05:00.000Z', '2026-11-30T18:20:00.000Z']
  // One stamp per update EVENT (both audience rows share the event_key), in
  // action order: coach + others rows of the same update stay identical.
  const strip = await db.query<{ key: string }>(
    `SELECT event_key AS key FROM messages WHERE conversation_id = $1 AND kind = 'update' AND subject_id = ANY($2)
     GROUP BY event_key ORDER BY min(id)`,
    [threadId, [b1.booking.id, b2.booking.id]])
  for (const [i, m] of strip.entries()) {
    const at = STRIP_STAMPS[i] ?? new Date(Date.parse(STRIP_STAMPS[STRIP_STAMPS.length - 1]) + (i - STRIP_STAMPS.length + 1) * 900_000).toISOString()
    await db.query(`UPDATE messages SET created_at = $2 WHERE event_key = $1`, [m.key, at])
  }
  const kinds = (await db.query<{ kind: string }>(
    `SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId])).map((r) => r.kind)
  return { threadId, posted: 1, kinds }
}

export async function seedConnectionAndDirectThread(): Promise<{
  request: { requestId: string; posted: boolean }
  direct: { threadId: string; posted: number; alexUnread: number }
  remind: { registrationId: string; reminded: boolean }
  badge: number
}> {
  const request = await seedPendingConnectionRequest()
  const direct = await seedMayaAlexDirectThread()
  const remind = await seedCampPaymentReminder()
  const strip = await seedDirectUpdateStrip().catch((error) => { throw new Error(`Update-strip fixture stopped: ${(error as Error).message}`) })
  const stock = await stockAlexIds()
  void strip
  return { request, direct, remind, badge: await unreadCount(db, stock.userId) }
}

const CAMP_TITLE = 'Winter Break Camp'

export async function seedCampPaymentReminder(): Promise<{ registrationId: string; reminded: boolean }> {
  assertThreadsEnv()
  const stock = await stockAlexIds()
  const mayaId = await userIdOf(MAYA)
  const [camp] = await db.query<{ id: string }>(
    `SELECT id FROM events WHERE creator_provider_id = $1 AND title = $2 AND status = 'published'`, [stock.providerId, CAMP_TITLE])
  if (!camp) throw new Error('Reminder fixture stopped: the Winter Break Camp is missing; run the camp builder first.')
  const [player] = await db.query<{ id: string }>(
    `SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL ORDER BY id LIMIT 1`, [mayaId])
  if (!player) throw new Error('Reminder fixture stopped: Maya has no player record.')
  const [option] = await db.query<{ id: string }>(
    `SELECT id FROM event_options WHERE event_id = $1 AND price_cents = 15000 ORDER BY position LIMIT 1`, [camp.id])
  if (!option) throw new Error('Reminder fixture stopped: the camp has no whole-camp price option.')
  const maya = (await loadActor(db, mayaId))!
  const { threadId } = await runAs(maya)('messages.start', { providerId: stock.providerId }) as { threadId: string }
  const [have] = await db.query<{ id: string }>(
    `SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'payment_remind'`, [threadId])
  const [reg] = await db.query<{ id: string; status: string; payment: string }>(
    `SELECT id, status, payment_status AS payment FROM event_registrations WHERE event_id = $1 AND booked_by_user_id = $2 AND player_id = $3 LIMIT 1`,
    [camp.id, mayaId, player.id])
  let registrationId = reg?.status === 'confirmed' && reg.payment === 'due' ? reg.id : null
  if (!registrationId) {
    const placed = await runAs(maya)('events.register', { eventId: camp.id, playerId: player.id, optionId: option.id, photoConsent: true, method: 'cash' }) as { registration: { id: string } }
    registrationId = placed.registration.id
    const [after] = await db.query<{ status: string; payment: string }>(
      `SELECT status, payment_status AS payment FROM event_registrations WHERE id = $1`, [registrationId])
    if (after.status !== 'confirmed' || after.payment !== 'due') {
      throw new Error('Reminder fixture stopped: Maya’s camp sign-up did not stay confirmed with payment due.')
    }
  }
  if (!have) {
    const alex = (await loadActor(db, stock.userId))!
    await runAs(alex)('money.remind', { registrationId })
  }
  await db.query(`UPDATE messages SET created_at = $1 WHERE conversation_id = $2 AND kind = 'update' AND update_kind = 'payment_remind'`,
    [FIXTURE_NOW, threadId])
  return { registrationId, reminded: !have }
}
