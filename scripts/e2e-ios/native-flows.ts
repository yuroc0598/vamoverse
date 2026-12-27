import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { formatMoney } from '../../src/lib/format'
import { check, freeSession, one, type Db } from './flows'
import type { Simulator } from './simulator'
import { NATIVE_APP_ID } from './xcode'

interface Shared {
  bookedSession?: string
  waitlistKid?: string
  childRun?: string
  awayRun?: string
  bookedSessionId?: string
  bookingId?: string
  lesson?: { id: string; next: string }
  lessonStart?: number
  importRun?: string
  usersBefore?: number
  certRun?: string
  remindersBefore?: number
  newPhone?: string
  oldHash?: string
  requestId?: string
  kenEmail?: string | null
  kenNotifyEmail?: boolean
  mayaMe?: { run: string; username: string; find: string | null }
  privatePrices?: { id: string; price: number }[]
  newPrice?: number
  visitor?: { phone: string; run: string; sessionId?: string; eventId?: string }
  juniorRun?: string
  campRun?: string
  campDay?: { eventId: string; dayId: string }
  campId?: string
  match?: { eventId: string; optionId: string; samRegistrationId: string }
  coachRun?: string
  privateSlot?: string
  clinic?: { offeringId: string; sessionId: string; dayStart?: Date }
  mayaClinicBooking?: string
  leeClinicBooking?: string
  timed?: { live: string; ended: string }
  rateBefore?: number
  juniorSlot?: string
  deadlineCamp?: string
  stoppedOffering?: string
  freezeCamp?: string
  freezeOption?: string
  paidFixBooking?: string
  typed?: { run: string; eventId: string; threadId: string; sessionId: string; caps: string; description: string }
  payHowRun?: string
  zelleQr?: string
  owedLesson?: { bookingId: string; sessionId: string }
  failedLesson?: string
  zelleLesson?: string
  miaSwitch?: { registrationId: string; playerId: string; optionId: string; priceCents: number }
  campCancel?: { registrationId: string; eventId: string }
  miaCamp?: { registrationId: string; eventId: string }
  event?: { session: string; title: string; search: string; waitlist?: string }
}

const leoOwedLesson = (db: Db) => one<{ bookingId: string; sessionId: string }>(db, `
  SELECT b.id AS "bookingId", b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id
  WHERE b.player_name = 'Leo Kim' AND b.pay_method = 'venmo' AND b.payment_status = 'due' AND s.starts_at < now()
  ORDER BY s.starts_at DESC LIMIT 1`)

const alexInfo = (db: Db) => one<{ slug: string; timezone: string; providerId: string; userId: string }>(db, `
  SELECT pr.slug, pr.timezone, pr.id AS "providerId", u.id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)

const DEV_PASSWORD = 'vamoverse-dev'
const CAMP_PRICE = 37500
const freshPhone = (offset: number) => `+1415555${String(3000 + ((Date.now() + offset) % 6000)).padStart(4, '0')}`

const shownPrivateSession = async (db: Db, slug: string) => {
  const port = Number(process.env.E2E_NATIVE_PORT || 3101)
  const response = await fetch(`http://localhost:${port}/api/commands/schedule.public`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug }),
  })
  const shown = ((await response.json()) as { data: { sessions: { id: string; kind: string; startsAt: string }[] } }).data.sessions
    .filter((s) => s.kind === 'private' && new Date(s.startsAt).getTime() > Date.now() + 2 * 86_400_000).map((s) => s.id)
  return one<{ id: string }>(db, `
    SELECT s.id FROM sessions s WHERE s.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id)
    ORDER BY s.starts_at LIMIT 1`, [shown])
}
const asParent = async (email: string) => {
  const port = Number(process.env.E2E_NATIVE_PORT || 3101)
  const base = `http://localhost:${port}`
  const headers = { 'content-type': 'application/json', ...(process.env.VAMO_DEV_KEY ? { 'x-vamo-dev-key': process.env.VAMO_DEV_KEY } : {}) }
  const signedIn = await (await fetch(`${base}/api/auth/dev`, { method: 'POST', headers, body: JSON.stringify({ email }) })).json() as { token?: string; data?: { token: string } }
  const token = signedIn.token ?? signedIn.data?.token
  return async <T>(command: string, input: object) => {
    const response = await fetch(`${base}/api/commands/${command}`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${token}` }, body: JSON.stringify(input) })
    return ((await response.json()) as { data: T }).data
  }
}

const offeredKid = async (eventId: string, optionLabel: string) => {
  for (const email of ['dave@demo.vamoverse.app', 'ken@demo.vamoverse.app', 'sarah@demo.vamoverse.app']) {
    const call = await asParent(email)
    const page = await call<{ options: { id: string; label: string }[]; family: { attend: string | null; guardianUserId: string | null; displayName: string; options: { optionId: string; eligible: boolean; waitlist?: boolean }[] }[] }>('events.view', { eventId })
    const option = page.options.find((o) => o.label === optionLabel)
    const kid = page.family.find((m) => m.guardianUserId && (m.attend === null || m.attend === 'pick') && m.options.some((o) => o.optionId === option?.id && (o.eligible || o.waitlist)))
    if (kid) return { email, name: kid.displayName }
  }
  const seen: string[] = []
  for (const email of ['dave@demo.vamoverse.app', 'ken@demo.vamoverse.app', 'sarah@demo.vamoverse.app']) {
    const call = await asParent(email)
    const page = await call<{ options: { id: string; label: string }[]; family: { attend: string | null; guardianUserId: string | null; displayName: string; options: { optionId: string; eligible: boolean; waitlist?: boolean; reason?: string | null }[] }[] } | null>('events.view', { eventId })
    seen.push(`${email}: ${page ? page.family.map((m) => `${m.displayName}[${m.attend}|${m.guardianUserId ? 'kid' : 'adult'}|${m.options.map((o) => `${page.options.find((x) => x.id === o.optionId)?.label}:${o.eligible}/${o.waitlist}/${o.reason}`).join(',')}]`).join(' ') : 'no page'}`)
  }
  throw new Error(`No seeded child is offered ${optionLabel} on this camp. ${seen.join(' || ')}`)
}

const signedUp = (db: Db, phone: string) => one<{ id: string; onboarded: boolean; passwordSet: boolean; name: string; notifySms: boolean }>(db, `
  SELECT id, onboarded_at IS NOT NULL AS onboarded, password_set_at IS NOT NULL AS "passwordSet", display_name AS name, notify_sms AS "notifySms"
  FROM users WHERE phone = $1`, [phone])

const weekdayLabel = (timezone: string, days: number) =>
  new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(new Date(Date.now() + days * 86_400_000))

export interface NativeStep {
  name: string
  hidden?: string
  test?: string
  prepare?: (db: Db, shared: Shared, sim: Simulator) => Promise<Record<string, string>>
  check?: (db: Db, shared: Shared) => Promise<string | void>
}

export const nativeJourneys: NativeStep[] = [
  {
    name: 'Player signs in with her mobile number and password',
    test: 'Journeys/test01_PlayerSignsIn',
    prepare: async () => ({ VAMO_PHONE: '4155550103', VAMO_PASSWORD: DEV_PASSWORD }),
    check: async (db) => {
      const row = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM users WHERE lower(email) = 'maya@demo.vamoverse.app'`)
      check(row.n === 1, `Expected one account for Maya, found ${row.n}`)
      return 'Maya signed in (one account)'
    },
  },
  {
    name: 'Player books and pays through checkout',
    test: 'Journeys/test02_PlayerBooksAndPays',
    prepare: async (db, shared) => {
      const session = await freeSession(db, `o.kind = 'hitting' AND 'card' = ANY(o.pay_methods) AND o.card_timing = 'at_booking'`)
      shared.bookedSessionId = session.id
      return { VAMO_SESSION_ID: session.id }
    },
    check: async (db, shared) => {
      const row = await one<{ id: string; status: string; paymentStatus: string; payment: string; playerName: string }>(db, `
        SELECT b.id, b.status, b.payment_status AS "paymentStatus", p.status AS payment, b.player_name AS "playerName"
        FROM bookings b JOIN payments p ON p.booking_id = b.id WHERE b.session_id = $1`, [shared.bookedSessionId])
      check(row.status === 'confirmed' && row.paymentStatus === 'paid' && row.payment === 'succeeded', `Booking/payment out of sync: ${JSON.stringify(row)}`)
      check(row.playerName === 'Maya Chen', `Booking name snapshot is ${row.playerName}`)
      shared.bookingId = row.id
      return `${shared.bookedSessionId}: confirmed, paid`
    },
  },
  {
    name: 'Player cancels and is refunded per the policy',
    test: 'Journeys/test03_PlayerCancels',
    prepare: async (_db, shared) => {
      check(shared.bookingId, 'No booking from the previous step')
      return { VAMO_BOOKING_ID: shared.bookingId }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string; paymentStatus: string; payment: string; amount: number; requested: number; refunded: number }>(db, `
        SELECT b.status, b.payment_status AS "paymentStatus", p.status AS payment, p.amount_cents AS amount,
               p.refund_requested_cents AS requested, p.refunded_cents AS refunded
        FROM bookings b JOIN payments p ON p.booking_id = b.id WHERE b.id = $1`, [shared.bookingId])
      check(row.refunded > 0 && row.refunded === row.requested, `Refund not executed: ${JSON.stringify(row)}`)
      if (row.status === 'cancelled') {
        check(row.refunded === row.amount && row.payment === 'refunded' && row.paymentStatus === 'refunded', `Full refund out of sync: ${JSON.stringify(row)}`)
      } else {
        check(row.status === 'late_cancelled' && row.refunded < row.amount && row.payment === 'partially_refunded', `Late cancel out of sync: ${JSON.stringify(row)}`)
      }
      return `${row.status}: $${row.refunded / 100} of $${row.amount / 100} back`
    },
  },
  {
    name: 'Player books a pay-after lesson with a saved card',
    test: 'Journeys/test04_PlayerBooksPayAfter',
    prepare: async (db, shared) => {
      const pair = await one<{ id: string; next: string }>(db, `
        SELECT s1.id, s2.id AS next FROM sessions s1 JOIN offerings o ON o.id = s1.offering_id
        JOIN sessions s2 ON s2.offering_id = s1.offering_id AND s2.starts_at = s1.ends_at
        WHERE o.kind = 'private' AND 'card' = ANY(o.pay_methods) AND o.card_timing = 'after_session' AND s1.status = 'scheduled' AND s2.status = 'scheduled'
          AND s1.starts_at > now() + interval '2 hours'
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id IN (s1.id, s2.id))
        ORDER BY s1.starts_at LIMIT 1`)
      shared.bookedSessionId = pair.id
      shared.lesson = pair
      return { VAMO_SESSION_ID: pair.id }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string }>(db, `SELECT status FROM bookings WHERE session_id = $1`, [shared.bookedSessionId])
      check(row.status === 'confirmed', `Booking is ${row.status}`)
      return `${shared.bookedSessionId}: confirmed`
    },
  },
  {
    name: 'Coach adds a student to the next lesson slot',
    test: 'Journeys/test05_CoachAddsStudent',
    prepare: async (_db, shared) => {
      check(shared.lesson, 'No lesson from the previous step')
      return { VAMO_SESSION_ID: shared.lesson.next }
    },
    check: async (db, shared) => {
      const sarah = await one<{ id: string }>(db, `SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.email = 'sarah@demo.vamoverse.app'`)
      const row = await one<{ status: string }>(db, `SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2`, [shared.lesson!.next, sarah.id])
      return `Sarah ${row.status}`
    },
  },
  {
    name: 'Coach cannot move a booked lesson onto another booked one',
    test: 'Journeys/test06_CoachCannotOverlap',
    prepare: async (db, shared) => {
      check(shared.lesson, 'No lesson from the previous steps')
      const before = await one<{ startsAt: Date }>(db, `SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [shared.lesson.id])
      shared.lessonStart = before.startsAt.getTime()
      return { VAMO_SESSION_ID: shared.lesson.id }
    },
    check: async (db, shared) => {
      const after = await one<{ startsAt: Date }>(db, `SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [shared.lesson!.id])
      check(after.startsAt.getTime() === shared.lessonStart, 'The session moved anyway')
      return 'refused with a toast'
    },
  },
  {
    name: 'From Chat → Invite, a coach sees the invite link and QR, imports contacts as invites only, and invites one person by phone',
    test: 'Journeys/test07_CoachImportsContacts',
    prepare: async (db, shared) => {
      const run = Date.now().toString(36)
      const users = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM users`)
      shared.importRun = run
      shared.usersBefore = users.n
      const suffix = String(Date.now()).slice(-4)
      return { VAMO_RUN: run, VAMO_PHONE_SUFFIX: suffix, VAMO_PHONE_SUFFIX2: String((Number(suffix) + 1) % 10000).padStart(4, '0') }
    },
    check: async (db, shared) => {
      const { importRun, usersBefore = -1 } = shared
      const usersAfter = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM users`)
      check(usersAfter.n === usersBefore, `Import created ${usersAfter.n - usersBefore} account(s)`)
      const invites = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM client_invites WHERE status = 'pending' AND name LIKE $1`, [`%${importRun}`])
      check(invites.n === 4, `Expected 4 pending invites (3 pasted, 1 by phone), found ${invites.n}`)
      return '3 pasted invites and 1 phone invite pending, no accounts created'
    },
  },
  {
    name: 'Coach with booked sessions cannot delete the account',
    test: 'Journeys/test08_CoachCannotDeleteAccount',
    check: async (db) => {
      await one(db, `SELECT id FROM users WHERE email = 'alex@demo.vamoverse.app'`)
      return 'refused with a toast'
    },
  },
  {
    name: 'Parent cannot remove a junior with an upcoming booking',
    test: 'Journeys/test09_ParentCannotRemoveJunior',
    prepare: async (db) => {
      const leo = await one<{ upcoming: number }>(db, `
        SELECT (SELECT count(*)::int FROM bookings b JOIN sessions s ON s.id = b.session_id
                WHERE b.player_id = p.id AND s.starts_at > now() AND b.status IN ('confirmed','invited','held')) AS upcoming
        FROM players p WHERE p.display_name = 'Leo Kim'`)
      check(leo.upcoming > 0, 'Seed data has no upcoming booking for Leo')
      return {}
    },
    check: async (db) => {
      await one(db, `SELECT 1 FROM players WHERE display_name = 'Leo Kim' AND guardian_user_id IS NOT NULL`)
      return 'refused; junior kept'
    },
  },
  {
    name: 'Coach adds a certification and it shows on the public page',
    test: 'Journeys/test10_CoachAddsCertification',
    prepare: async (db, shared) => {
      shared.certRun = String(Date.now()).slice(-6)
      const alex = await one<{ slug: string }>(db, `SELECT pr.slug FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)
      return { VAMO_RUN: shared.certRun, VAMO_SLUG: alex.slug }
    },
    check: async (db, shared) => {
      const row = await one<{ name: string; yearEarned: number }>(db, `
        SELECT c.name, c.year_earned AS "yearEarned" FROM provider_certifications c WHERE c.level = $1`, [`Run ${shared.certRun}`])
      check(row.yearEarned === 2018, `Saved year is ${row.yearEarned}`)
      return `${row.name} · Run ${shared.certRun} · 2018 saved and shown publicly`
    },
  },
  {
    name: 'Coach reminds a player who owes; the next reminder waits a day',
    test: 'Journeys/test11_CoachSendsPaymentReminder',
    prepare: async (db, shared) => {
      const before = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM payment_reminders WHERE kind = 'manual'`)
      shared.remindersBefore = before.n
      return {}
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ bookingId: string; sentBy: string | null }>(`
        SELECT r.booking_id AS "bookingId", u.email AS "sentBy" FROM payment_reminders r
        LEFT JOIN users u ON u.id = r.sent_by_user_id WHERE r.kind = 'manual' ORDER BY r.sent_at`)
      check(rows.length === (shared.remindersBefore ?? 0) + 1, `Expected one new manual reminder, found ${rows.length - (shared.remindersBefore ?? 0)}`)
      const last = rows[rows.length - 1]
      check(last.sentBy === 'alex@demo.vamoverse.app', `Reminder sent by ${last.sentBy}`)
      return `reminder for ${last.bookingId}; a second one is refused today`
    },
  },
  {
    name: 'Coach opens last month and shares its CSV',
    test: 'Journeys/test12_CoachExportsMonth',
    prepare: async (db) => {
      const alex = await one<{ timezone: string }>(db, `SELECT pr.timezone FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)
      const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: alex.timezone, year: 'numeric', month: '2-digit' }).format(new Date()).split('-').map(Number)
      const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
      const refunds = await one<{ n: number }>(db, `
        SELECT count(*)::int AS n FROM payment_refunds r JOIN payments p ON p.id = r.payment_id
        WHERE p.provider_id = (SELECT pr.id FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app')
          AND to_char(r.refunded_at AT TIME ZONE $1, 'YYYY-MM') = $2`, [alex.timezone, previous])
      check(refunds.n > 0, `Seed data has no refund for Alex in ${previous}`)
      return { VAMO_MONTH: previous }
    },
    check: async () => 'month view with its refund row; CSV handed to the share sheet',
  },
  {
    name: 'A new person signs up with a texted code, sets a password, fills the one setup page, and gets in',
    test: 'Journeys/test13_NewAccountSignsUp',
    prepare: async (_db, shared) => {
      shared.newPhone = freshPhone(0)
      return { VAMO_PHONE: shared.newPhone.slice(2), VAMO_PASSWORD: DEV_PASSWORD }
    },
    check: async (db, shared) => {
      const row = await signedUp(db, shared.newPhone!)
      check(row.passwordSet && row.onboarded && row.name === 'Nina Park', `Sign-up not finished: ${JSON.stringify(row)}`)
      check(row.notifySms, 'Texts should be on by default')
      const level = await one<{ ntrp: number | null }>(db, `SELECT p.ntrp::float AS ntrp FROM players p WHERE p.user_id = $1 AND p.guardian_user_id IS NULL`, [row.id])
      check(level.ntrp === 3.5, `Own level not saved: NTRP ${level.ntrp}`)
      const handle = await one<{ username: string }>(db, `SELECT username FROM users WHERE id = $1`, [row.id])
      check(handle.username.startsWith('ninapark'), `Expected the suggested @ninapark…, found @${handle.username}`)
      return `${shared.newPhone}: password set, texts on, NTRP 3.5, @${handle.username}, set up`
    },
  },
  {
    name: 'A player who forgot her password gets a code, sets a new one, and signs in with it',
    test: 'Journeys/test14_PlayerResetsPassword',
    prepare: async (db, shared) => {
      const before = await one<{ hash: string }>(db, `SELECT password_hash AS hash FROM users WHERE phone = '+14155550102'`)
      shared.oldHash = before.hash
      return { VAMO_PHONE: '4155550102', VAMO_NEW_PASSWORD: 'Rally-serve-7731' }
    },
    check: async (db, shared) => {
      const row = await one<{ hash: string }>(db, `SELECT password_hash AS hash FROM users WHERE phone = '+14155550102'`)
      check(row.hash !== shared.oldHash, 'Password not changed')
      return 'Sam reset the password with a code and signed in with the new one'
    },
  },
  {
    name: 'A parent signs up and adds two kids on the setup page',
    test: 'Journeys/test15_ParentSetsUpWithTwoKids',
    prepare: async (_db, shared) => {
      shared.juniorRun = String(Date.now()).slice(-5)
      shared.newPhone = freshPhone(17)
      return { VAMO_RUN: shared.juniorRun, VAMO_PHONE: shared.newPhone.slice(2), VAMO_PASSWORD: DEV_PASSWORD }
    },
    check: async (db, shared) => {
      const parent = await signedUp(db, shared.newPhone!)
      check(parent.onboarded, 'Setup not finished')
      const { rows } = await db.query<{ name: string; tier: string | null; consent: boolean }>(`
        SELECT p.display_name AS name, p.tier,
               EXISTS (SELECT 1 FROM guardian_consents g WHERE g.player_id = p.id) AS consent
        FROM players p WHERE p.guardian_user_id = $1 ORDER BY p.display_name`, [parent.id])
      check(rows.length === 2, `Expected two kids, found ${rows.length}`)
      check(rows.every((r) => r.consent), `Guardian consent missing: ${JSON.stringify(rows)}`)
      return rows.map((r) => `${r.name} (${r.tier})`).join(', ') + ' with guardian consent'
    },
  },
  {
    name: 'Coach creates a camp as a draft and publishes it',
    test: 'Journeys/test16_CoachCreatesCamp',
    prepare: async (_db, shared) => {
      shared.campRun = String(Date.now()).slice(-6)
      return { VAMO_RUN: shared.campRun }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string; days: number; options: number; price: number; creator: string }>(db, `
        SELECT e.status, (SELECT count(*)::int FROM event_days d WHERE d.event_id = e.id) AS days,
               (SELECT count(*)::int FROM event_options o WHERE o.event_id = e.id) AS options,
               (SELECT min(o.price_cents)::int FROM event_options o WHERE o.event_id = e.id) AS price, u.email AS creator
        FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id WHERE e.title = $1`, [`Camp ${shared.campRun}`])
      check(row.status === 'published' && row.creator === 'alex@demo.vamoverse.app', `Camp not published by Alex: ${JSON.stringify(row)}`)
      check(row.days >= 1 && row.options === 1 && row.price === 35000, `Camp days/options wrong: ${JSON.stringify(row)}`)
      return `Camp ${shared.campRun}: published, ${row.days} days, $350`
    },
  },
  {
    name: 'An invited co-host accepts from Hosting',
    hidden: 'co-hosts are hidden in the app for now',
    test: 'Journeys/test17_CoHostAcceptsInvite',
    check: async (db) => {
      const row = await one<{ status: string }>(db, `
        SELECT h.status FROM event_hosts h JOIN users u ON u.id = h.user_id JOIN events e ON e.id = h.event_id
        WHERE u.email = 'sam@demo.vamoverse.app' AND e.title = 'Junior Camp'`)
      check(row.status === 'accepted', `Sam's co-host invite is ${row.status}`)
      return 'Sam co-hosts Junior Camp'
    },
  },
  {
    name: 'A parent signs up a junior for the camp: no photos, the waiver, and pays',
    test: 'Journeys/test18_ParentSignsUpForCamp',
    prepare: async (db, shared) => {
      await db.query(`UPDATE players SET tier = 'orange_ball' WHERE display_name = 'Noah Kim' AND tier IS NULL`)
      const camp = await one<{ id: string }>(db, `SELECT id FROM events WHERE title = 'Junior Camp'`)
      shared.campId = camp.id
      return { VAMO_EVENT_ID: camp.id }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string; paymentStatus: string; photoConsent: boolean; signature: string | null; waiverVersion: number | null; latest: number }>(db, `
        SELECT r.status, r.payment_status AS "paymentStatus", r.photo_consent AS "photoConsent", r.waiver_signature_name AS signature,
               w.version AS "waiverVersion", (SELECT max(version) FROM event_waivers WHERE event_id = r.event_id) AS latest
        FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN event_waivers w ON w.id = r.waiver_id
        WHERE r.event_id = $1 AND r.player_name = 'Noah Kim' AND o.label = 'Whole week'`, [shared.campId])
      check(row.status === 'confirmed' && row.paymentStatus === 'paid', `Sign-up not paid: ${JSON.stringify(row)}`)
      check(row.photoConsent === false, 'Photo consent should be no')
      check(row.signature === 'Dave Kim' && row.waiverVersion === row.latest, `Waiver not recorded: ${JSON.stringify(row)}`)
      return `Noah: Whole week, paid, no photos, waiver v${row.waiverVersion} signed by Dave Kim`
    },
  },
  {
    name: 'A host sees a sign-up marked No photos and takes attendance',
    test: 'Journeys/test19_HostTakesAttendance',
    prepare: async (db, shared) => {
      const day = await one<{ eventId: string; dayId: string }>(db, `
        SELECT e.id AS "eventId", d.id AS "dayId" FROM events e JOIN event_days d ON d.event_id = e.id
        WHERE e.title = 'Junior Camp' AND d.status = 'scheduled' ORDER BY d.starts_at LIMIT 1`)
      shared.campDay = day
      return { VAMO_EVENT_ID: day.eventId, VAMO_DAY_ID: day.dayId }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string }>(db, `
        SELECT a.status FROM event_attendance a JOIN event_registrations r ON r.id = a.registration_id
        WHERE a.event_day_id = $1 AND r.player_name = 'Leo Kim'`, [shared.campDay?.dayId])
      check(row.status === 'present', `Leo's attendance is ${row.status}`)
      return 'Leo marked present on the first camp day'
    },
  },
  {
    name: 'A full option takes a waitlist sign-up instead',
    test: 'Journeys/test20_ParentJoinsWaitlist',
    prepare: async (db, shared) => {
      const camp = await one<{ id: string }>(db, `SELECT id FROM events WHERE title = 'Junior Camp'`)
      shared.campId = camp.id
      await db.query(`UPDATE players SET tier = COALESCE((SELECT o.level_tiers[1] FROM event_options o WHERE o.event_id = $1 AND o.label = 'Mon–Wed'), 'orange_ball')
        WHERE display_name = 'Kai Ito' AND tier IS NULL`, [camp.id])
      const kid = await offeredKid(camp.id, 'Mon–Wed')
      shared.waitlistKid = kid.name
      return { VAMO_EVENT_ID: camp.id, VAMO_PARENT_EMAIL: kid.email, VAMO_KID: kid.name }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string; paymentStatus: string }>(db, `
        SELECT r.status, r.payment_status AS "paymentStatus" FROM event_registrations r JOIN event_options o ON o.id = r.option_id
        WHERE r.event_id = $1 AND r.player_name = $2 AND o.label = 'Mon–Wed'`, [shared.campId, shared.waitlistKid])
      check(row.status === 'waitlisted' && row.paymentStatus !== 'paid', `Expected a waitlist entry, got ${JSON.stringify(row)}`)
      return `${shared.waitlistKid} waitlisted on the full Mon–Wed option, nothing charged`
    },
  },
  {
    name: 'A player resets the private calendar link',
    test: 'Journeys/test21_PlayerResetsCalendarLink',
    check: async (db) => {
      const row = await one<{ rotated: boolean }>(db, `
        SELECT f.rotated_at IS NOT NULL AS rotated FROM calendar_feeds f JOIN users u ON u.id = f.user_id WHERE u.email = 'maya@demo.vamoverse.app'`)
      check(row.rotated, 'The calendar link was not reset')
      return 'Maya’s calendar link reset (the old one stops working)'
    },
  },
  {
    name: 'A player enters a doubles division with a partner’s link',
    test: 'Journeys/test22_PlayerEntersDoublesWithPartnerLink',
    prepare: async (db, shared) => {
      await db.query(`UPDATE players SET ntrp = 4, tier = NULL WHERE user_id = (SELECT id FROM users WHERE email = 'lee@demo.vamoverse.app') AND ntrp IS NULL`)
      const sam = await one<{ eventId: string; optionId: string; code: string; registrationId: string }>(db, `
        SELECT r.event_id AS "eventId", r.option_id AS "optionId", r.partner_invite_code AS code, r.id AS "registrationId"
        FROM event_registrations r JOIN events e ON e.id = r.event_id
        WHERE e.title = 'Fremont Open' AND r.player_name = 'Sam Okafor' AND r.looking_for_partner AND r.partner_invite_code IS NOT NULL`)
      shared.match = { eventId: sam.eventId, optionId: sam.optionId, samRegistrationId: sam.registrationId }
      return { VAMO_EVENT_ID: sam.eventId, VAMO_PARTNER_CODE: sam.code }
    },
    check: async (db, shared) => {
      const row = await one<{ partner: string | null; status: string }>(db, `
        SELECT r.partner_registration_id AS partner, r.status FROM event_registrations r
        WHERE r.option_id = $1 AND r.booked_by_user_id = (SELECT id FROM users WHERE email = 'lee@demo.vamoverse.app')`, [shared.match?.optionId])
      check(row.partner === shared.match?.samRegistrationId, `Lee not paired with Sam: ${JSON.stringify(row)}`)
      return `Lee entered Open doubles (${row.status}) paired with Sam`
    },
  },
  {
    name: 'A host makes and publishes a draw, sets a time and court, and enters the score',
    test: 'Journeys/test23_HostRunsDrawAndScores',
    prepare: async (_db, shared) => {
      check(Boolean(shared.match), 'Run the partner-link step first (it fills the doubles division)')
      return { VAMO_EVENT_ID: shared.match!.eventId, VAMO_OPTION_ID: shared.match!.optionId }
    },
    check: async (db, shared) => {
      const draw = await one<{ status: string }>(db, `SELECT status FROM event_draws WHERE option_id = $1`, [shared.match?.optionId])
      const match = await one<{ status: string; winner: string | null; court: string | null }>(db, `
        SELECT status, winner, court_label AS court FROM event_matches WHERE option_id = $1 AND winner IS NOT NULL ORDER BY updated_at DESC LIMIT 1`, [shared.match?.optionId])
      check(draw.status === 'published', `Draw is ${draw.status}`)
      check(match.status === 'completed' && match.winner === 'a' && match.court === 'Court 1', `Match not scored: ${JSON.stringify(match)}`)
      return 'Open doubles: draw published, Court 1, 6–3 6–4 entered'
    },
  },
  {
    name: 'A parent opens the coach’s link, sees certifications, prices and policy, and books a junior (needs 1, 4)',
    test: 'Journeys/test24_ParentBooksJuniorFromCoachPage',
    prepare: async (db) => ({ VAMO_SLUG: (await alexInfo(db)).slug }),
    check: async (db) => {
      const row = await one<{ status: string; paymentStatus: string; bookedBy: string; title: string }>(db, `
        SELECT b.status, b.payment_status AS "paymentStatus", u.email AS "bookedBy", o.title FROM bookings b
        JOIN offerings o ON o.id = b.offering_id JOIN users u ON u.id = b.booked_by_user_id
        WHERE b.player_name = 'Kai Ito' AND o.title = 'Junior Development (10–14)' ORDER BY b.created_at DESC LIMIT 1`)
      check(row.status === 'confirmed' && row.bookedBy === 'ken@demo.vamoverse.app', `Kai's booking: ${JSON.stringify(row)}`)
      return `Kai booked by Ken into ${row.title} (${row.status}, payment ${row.paymentStatus})`
    },
  },
  {
    name: 'Coach changes the private rate and opens weekly slots; the new rate fills in (needs 2, 5)',
    test: 'Journeys/test25_CoachSetsRateAndOpensSlots',
    prepare: async (db, shared) => {
      shared.coachRun = String(Date.now()).slice(-6)
      return { VAMO_RUN: shared.coachRun, VAMO_WEEKDAY: weekdayLabel((await alexInfo(db)).timezone, 0) }
    },
    check: async (db, shared) => {
      const alex = await one<{ rate: number }>(db, `SELECT rate_private_cents AS rate FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)
      check(alex.rate === 9500, `Private rate is ${alex.rate}`)
      const row = await one<{ kind: string; price: number; slots: number; sessions: number; first: Date }>(db, `
        SELECT o.kind, o.price_cents AS price, o.slots_per_day AS slots,
               (SELECT count(*)::int FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled') AS sessions,
               (SELECT min(s.starts_at) FROM sessions s WHERE s.offering_id = o.id) AS first
        FROM offerings o WHERE o.title = $1`, [`Privates ${shared.coachRun}`])
      check(row.kind === 'private' && row.price === 9500 && row.slots === 4, `Slots saved wrong: ${JSON.stringify(row)}`)
      check(row.sessions >= 4, `Only ${row.sessions} open slots were created`)
      return `rate $95; ${row.sessions} open $95 private slots (4 a day, weekly) from ${row.first.toISOString()}`
    },
  },
  {
    name: 'Coach adds a lesson bundle at their own price; it shows on the page (need 5)',
    test: 'Journeys/test26_CoachAddsBundle',
    prepare: async (db, shared) => {
      shared.coachRun ??= String(Date.now()).slice(-6)
      return { VAMO_RUN: shared.coachRun, VAMO_SLUG: (await alexInfo(db)).slug }
    },
    check: async (db, shared) => {
      const row = await one<{ credits: number; price: number; active: boolean }>(db, `
        SELECT credits, price_cents AS price, active FROM packages WHERE name = $1`, [`8 privates ${shared.coachRun}`])
      check(row.credits === 8 && row.price === 68000 && row.active, `Bundle saved wrong: ${JSON.stringify(row)}`)
      return '8 privates for $680 ($85 each), selling'
    },
  },
  {
    name: 'A player buys a bundle, then books a lesson with a credit (need 6)',
    test: 'Journeys/test27_PlayerBuysBundleAndUsesCredit',
    prepare: async (db, shared) => {
      const slot = await freeSession(db, `o.kind = 'private' AND o.title = 'Private lesson' AND o.accepts_credits`)
      shared.privateSlot = slot.id
      return { VAMO_SLUG: (await alexInfo(db)).slug, VAMO_SESSION_ID: slot.id }
    },
    check: async (db, shared) => {
      const purchase = await one<{ status: string; total: number; used: number }>(db, `
        SELECT pp.status, pp.credits_total AS total, pp.credits_used AS used FROM package_purchases pp
        JOIN users u ON u.id = pp.owner_user_id WHERE u.email = 'maya@demo.vamoverse.app' ORDER BY pp.created_at DESC LIMIT 1`)
      const booking = await one<{ status: string; paymentStatus: string; purchase: string | null }>(db, `
        SELECT b.status, b.payment_status AS "paymentStatus", b.package_purchase_id AS purchase FROM bookings b WHERE b.session_id = $1`, [shared.privateSlot])
      check(purchase.status === 'active' && purchase.total === 10, `Bundle purchase: ${JSON.stringify(purchase)}`)
      check(booking.status === 'confirmed' && booking.paymentStatus === 'credit' && booking.purchase, `Credit booking: ${JSON.stringify(booking)}`)
      check(purchase.used === 1, `Credits used is ${purchase.used}, expected 1`)
      return `bundle active; lesson paid by credit; ${purchase.total - purchase.used} left`
    },
  },
  {
    name: 'Coach makes a student a weekly regular: one add books every week (need 3)',
    test: 'Journeys/test28_CoachMakesWeeklyRegular',
    prepare: async (db, shared) => {
      const slot = await freeSession(db, `o.kind = 'private' AND o.title = 'Private lesson'`)
      shared.privateSlot = slot.id
      return { VAMO_SESSION_ID: slot.id }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ status: string; startsAt: Date }>(`
        SELECT b.status, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
        JOIN sessions first ON first.id = $1
        WHERE b.offering_id = first.offering_id AND b.player_name = 'Sarah Patel' AND s.starts_at >= first.starts_at
          AND extract(dow FROM s.starts_at) = extract(dow FROM first.starts_at) AND s.starts_at::time = first.starts_at::time
        ORDER BY s.starts_at`, [shared.privateSlot])
      check(rows.length > 1, `Sarah is on ${rows.length} week(s) of this slot`)
      return `Sarah on ${rows.length} weeks of the slot (${[...new Set(rows.map((r) => r.status))].join(', ')})`
    },
  },
  {
    name: 'Coach marks a no-show; the policy’s fee applies by itself (need 8)',
    test: 'Journeys/test29_CoachMarksNoShow',
    prepare: async (db, shared) => {
      check(shared.lesson, 'Needs the pay-after lesson from journey 4 (run 4 first)')
      await db.query(`UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1`, [shared.lesson.id])
      return { VAMO_SESSION_ID: shared.lesson.id }
    },
    check: async (db, shared) => {
      const booking = await one<{ id: string; status: string; paymentStatus: string; price: number; pct: number }>(db, `
        SELECT b.id, b.status, b.payment_status AS "paymentStatus", b.price_cents AS price, pr.no_show_fee_pct AS pct
        FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.session_id = $1 AND b.player_name = 'Maya Chen'`, [shared.lesson!.id])
      check(booking.status === 'no_show', `Booking is ${booking.status}`)
      const { rows } = await db.query<{ purpose: string; amount: number; status: string }>(`
        SELECT purpose, amount_cents AS amount, status FROM payments WHERE booking_id = $1 ORDER BY created_at`, [booking.id])
      const expected = Math.round(booking.price * booking.pct / 100)
      const charged = rows.filter((p) => p.status === 'succeeded' && p.purpose !== 'card_setup').reduce((sum, p) => sum + p.amount, 0)
      check(charged === expected, `No-show fee: policy ${booking.pct}% of $${booking.price / 100} = $${expected / 100}, charged $${charged / 100} (payment status ${booking.paymentStatus}; payments ${JSON.stringify(rows)})`)
      return `no-show; $${charged / 100} charged (${booking.pct}% policy)`
    },
  },
  {
    name: 'Coach sets up a weekly clinic once: 2 spots, pay when booking (need 10)',
    test: 'Journeys/test30_CoachCreatesClinic',
    prepare: async (db, shared) => {
      shared.coachRun ??= String(Date.now()).slice(-6)
      return { VAMO_RUN: shared.coachRun, VAMO_WEEKDAY: weekdayLabel((await alexInfo(db)).timezone, 5) }
    },
    check: async (db, shared) => {
      const row = await one<{ id: string; kind: string; capacity: number; price: number; methods: string[]; timing: string | null; sessions: number }>(db, `
        SELECT o.id, o.kind, o.capacity, o.price_cents AS price, o.pay_methods AS methods, o.card_timing AS timing,
               (SELECT count(*)::int FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled') AS sessions
        FROM offerings o WHERE o.title = $1`, [`Clinic ${shared.coachRun}`])
      check(row.kind === 'group' && row.capacity === 2 && row.price === 4000 && row.methods.includes('card') && row.timing === 'at_booking', `Clinic saved wrong: ${JSON.stringify(row)}`)
      check(row.sessions >= 2, `Only ${row.sessions} sessions created for a weekly clinic`)
      const first = await one<{ id: string }>(db, `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > now() ORDER BY starts_at LIMIT 1`, [row.id])
      shared.clinic = { offeringId: row.id, sessionId: first.id }
      return `Clinic ${shared.coachRun}: weekly, 2 spots, $40 pay now, ${row.sessions} sessions`
    },
  },
  {
    name: 'Two players book the clinic and pay; it’s full (needs 6, 10)',
    test: 'Journeys/test31_PlayersFillClinic',
    prepare: async (_db, shared) => {
      check(shared.clinic, 'Needs the clinic from journey 30')
      return { VAMO_SESSION_ID: shared.clinic.sessionId }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ name: string; status: string; paymentStatus: string; id: string }>(`
        SELECT player_name AS name, status, payment_status AS "paymentStatus", id FROM bookings WHERE session_id = $1 ORDER BY created_at`, [shared.clinic!.sessionId])
      check(rows.length === 2 && rows.every((r) => r.status === 'confirmed' && r.paymentStatus === 'paid'), `Clinic roster: ${JSON.stringify(rows)}`)
      shared.mayaClinicBooking = rows.find((r) => r.name === 'Maya Chen')?.id
      return 'Maya and Sarah booked and paid; 2/2'
    },
  },
  {
    name: 'The full clinic offers the waitlist instead; nothing is charged (needs 9, 10)',
    test: 'Journeys/test32_PlayerJoinsClinicWaitlist',
    prepare: async (_db, shared) => {
      check(shared.clinic, 'Needs the clinic from journey 30')
      return { VAMO_SESSION_ID: shared.clinic.sessionId }
    },
    check: async (db, shared) => {
      const row = await one<{ id: string; status: string; paymentStatus: string }>(db, `
        SELECT id, status, payment_status AS "paymentStatus" FROM bookings WHERE session_id = $1 AND player_name = 'Lee Park'`, [shared.clinic!.sessionId])
      check(row.status === 'waitlisted' && row.paymentStatus === 'none', `Lee: ${JSON.stringify(row)}`)
      shared.leeClinicBooking = row.id
      return 'Lee on the waitlist, nothing charged'
    },
  },
  {
    name: 'A player cancels; the freed spot goes to the waitlist first, who claims and pays (need 9)',
    test: 'Journeys/test33_FreedSpotGoesToWaitlist',
    prepare: async (_db, shared) => {
      check(shared.mayaClinicBooking && shared.leeClinicBooking, 'Needs journeys 31 and 32')
      return { VAMO_BOOKING_ID: shared.mayaClinicBooking, VAMO_WAITLIST_BOOKING_ID: shared.leeClinicBooking }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ name: string; status: string; paymentStatus: string }>(`
        SELECT player_name AS name, status, payment_status AS "paymentStatus" FROM bookings WHERE session_id = $1 ORDER BY created_at`, [shared.clinic!.sessionId])
      const lee = rows.find((r) => r.name === 'Lee Park')
      check(lee?.status === 'confirmed' && lee.paymentStatus === 'paid', `Lee after the offer: ${JSON.stringify(rows)}`)
      const told = await one<{ n: number }>(db, `
        SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = 'lee@demo.vamoverse.app' AND n.link LIKE $1`, [`%${shared.leeClinicBooking}%`])
      check(told.n > 0, 'Lee was never notified that a spot opened')
      return `Maya ${rows.find((r) => r.name === 'Maya Chen')?.status}; Lee offered (${told.n} notification(s)), claimed and paid`
    },
  },
  {
    name: 'Coach sends one message to everyone in the clinic (need 11)',
    test: 'Journeys/test34_CoachMessagesClinic',
    prepare: async (_db, shared) => {
      check(shared.clinic, 'Needs the clinic from journey 30')
      return { VAMO_SESSION_ID: shared.clinic.sessionId, VAMO_RUN: shared.coachRun! }
    },
    check: async (db, shared) => {
      const thread = await one<{ id: string }>(db, `
        SELECT c.id FROM conversations c JOIN messages m ON m.conversation_id = c.id
        WHERE c.offering_id = $1 AND m.body LIKE $2 LIMIT 1`, [shared.clinic!.offeringId, `Court change ${shared.coachRun}%`])
      const { rows } = await db.query<{ email: string }>(`
        SELECT u.email FROM conversation_members cm JOIN users u ON u.id = cm.user_id WHERE cm.conversation_id = $1`, [thread.id])
      const members = rows.map((r) => r.email)
      for (const who of ['sarah@demo.vamoverse.app', 'lee@demo.vamoverse.app']) check(members.includes(who), `${who} is not in the clinic conversation (members: ${members.join(', ')})`)
      const notified = await one<{ n: number }>(db, `
        SELECT count(DISTINCT n.user_id)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE u.email IN ('sarah@demo.vamoverse.app', 'lee@demo.vamoverse.app') AND n.link LIKE $1`, [`%${thread.id}%`])
      check(notified.n === 2, `Only ${notified.n} of the 2 booked players got a notification for the message`)
      return `message reached ${members.length} members (${members.join(', ')}); Sarah and Lee notified`
    },
  },
  {
    name: 'Coach rains out the day: everyone told and refunded (need 12)',
    test: 'Journeys/test35_CoachRainsOutDay',
    prepare: async (_db, shared) => {
      check(shared.clinic, 'Needs the clinic from journey 30')
      check(shared.mayaClinicBooking && shared.leeClinicBooking, 'Needs journeys 31–33 first (Sarah and Lee booked and paid on the clinic)')
      return { VAMO_SESSION_ID: shared.clinic.sessionId }
    },
    check: async (db, shared) => {
      const alex = await alexInfo(db)
      const { rows: sessions } = await db.query<{ title: string; status: string }>(`
        SELECT o.title, s.status FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN sessions c ON c.id = $1
        WHERE s.provider_id = $2 AND (s.starts_at AT TIME ZONE $3)::date = (c.starts_at AT TIME ZONE $3)::date`, [shared.clinic!.sessionId, alex.providerId, alex.timezone])
      check(sessions.every((s) => s.status === 'cancelled'), `Sessions that day: ${JSON.stringify(sessions)}`)
      const { rows } = await db.query<{ name: string; status: string; amount: number | null; refunded: number | null; told: number }>(`
        SELECT b.player_name AS name, b.status, p.amount_cents AS amount, p.refunded_cents AS refunded,
               (SELECT count(*)::int FROM notifications n WHERE n.user_id = b.booked_by_user_id AND n.created_at > now() - interval '10 minutes'
                  AND (n.link LIKE '%' || b.id || '%' OR n.link LIKE '%' || b.session_id || '%')) AS told
        FROM bookings b LEFT JOIN payments p ON p.booking_id = b.id AND p.purpose = 'booking'
        WHERE b.session_id = $1 AND b.player_name IN ('Sarah Patel', 'Lee Park')`, [shared.clinic!.sessionId])
      check(rows.length === 2, `Needs journeys 31–33 first: found ${rows.length} of Sarah's and Lee's clinic bookings`)
      for (const r of rows) {
        check(r.status === 'cancelled' && r.amount !== null && r.refunded === r.amount, `${r.name} not refunded in full: ${JSON.stringify(r)}`)
        check(r.told > 0, `${r.name} was not notified of the rain-out`)
      }
      return `${sessions.length} session(s) cancelled; ${rows.map((r) => `${r.name} refunded $${(r.refunded ?? 0) / 100}`).join(', ')}; all notified`
    },
  },
  {
    name: 'Coach sees the week on the phone and has a calendar link that works (need 14)',
    test: 'Journeys/test36_CoachSeesWeekAndCalendar',
    check: async (db, shared) => {
      const feed = await one<{ token: string }>(db, `
        SELECT f.token FROM calendar_feeds f JOIN users u ON u.id = f.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)
      const port = Number(process.env.E2E_NATIVE_PORT || 3101)
      const response = await fetch(`http://localhost:${port}/api/calendar/${feed.token}.ics`)
      const ics = await response.text()
      check(response.ok && ics.includes('BEGIN:VCALENDAR'), `Calendar feed: HTTP ${response.status}`)
      check(ics.includes('3.5 Doubles Clinic'), 'The feed is missing the 3.5 Doubles Clinic')
      if (shared.coachRun) {
        const clinic = ics.split('BEGIN:VEVENT').find((e) => e.includes(`Clinic ${shared.coachRun}`))
        check(clinic, `The feed is missing Clinic ${shared.coachRun}`)
        check(/STATUS:CANCELLED|Cancelled|CANCELLED/.test(clinic), 'The rained-out clinic is not marked cancelled in the feed')
      }
      return `feed has ${ics.split('BEGIN:VEVENT').length - 1} events, incl. the clinic and the rained-out day marked cancelled`
    },
  },
  {
    name: 'Coach can’t change a session once it has started, or cancel it once it has ended (F2)',
    test: 'Journeys/test37_CoachStartedSessionLimits',
    prepare: async (db, shared) => {
      const alex = await alexInfo(db)
      const { rows } = await db.query<{ id: string }>(`
        SELECT s.id FROM sessions s WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day'
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) ORDER BY s.starts_at DESC LIMIT 2`, [alex.providerId])
      check(rows.length === 2, 'Needs two empty future sessions of Alex')
      await db.query(`UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1`, [rows[0].id])
      await db.query(`UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1`, [rows[1].id])
      shared.timed = { live: rows[0].id, ended: rows[1].id }
      const later = await one<{ later: boolean }>(db, `
        SELECT EXISTS (SELECT 1 FROM sessions s, sessions e, providers p WHERE e.id = $2 AND p.id = $1 AND s.provider_id = $1
          AND s.status = 'scheduled' AND s.starts_at > now()
          AND s.starts_at < (((e.starts_at AT TIME ZONE p.timezone)::date + 1)::timestamp AT TIME ZONE p.timezone)) AS later`, [alex.providerId, rows[1].id])
      return { VAMO_LIVE_SESSION_ID: rows[0].id, VAMO_ENDED_SESSION_ID: rows[1].id, VAMO_LATER_TODAY: later.later ? '1' : '0' }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id IN ($1, $2)`, [shared.timed!.live, shared.timed!.ended])
      check(rows.every((r) => r.status === 'scheduled'), `Sessions changed: ${JSON.stringify(rows)}`)
      return 'in progress: no Change, Cancel kept; ended: no Change, no Cancel'
    },
  },
  {
    name: 'A mistyped $9,590 private rate is refused, with the message on the rate field (F3)',
    test: 'Journeys/test38_CoachRateTooHigh',
    prepare: async (db, shared) => {
      const alex = await one<{ rate: number }>(db, `SELECT rate_private_cents AS rate FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)
      shared.rateBefore = alex.rate
      return { VAMO_RATE: String(alex.rate / 100) }
    },
    check: async (db, shared) => {
      const alex = await one<{ rate: number }>(db, `SELECT rate_private_cents AS rate FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'alex@demo.vamoverse.app'`)
      check(alex.rate === shared.rateBefore, `Private rate changed to ${alex.rate}`)
      return `refused; rate stays $${alex.rate / 100}`
    },
  },
  {
    name: 'A coach adds a Venmo username and uploads a Zelle QR code from Photos (P1)',
    test: 'Journeys/test39_CoachSetsUpVenmoAndZelle',
    prepare: async (db, shared, sim) => {
      shared.payHowRun = String(Date.now()).slice(-6)
      const data = Buffer.from(JSON.stringify({ name: 'Sam Okafor', token: 'sam@demo.vamoverse.app', action: 'payment' })).toString('base64')
      shared.zelleQr = `https://enroll.zellepay.com/qr-codes?data=${data}`
      await db.query(`UPDATE providers SET venmo_handle = NULL, venmo_qr = NULL, zelle_qr = NULL, zelle_contact = NULL
        WHERE user_id = (SELECT id FROM users WHERE email = 'sam@demo.vamoverse.app')`)
      const png = join(mkdtempSync(join(tmpdir(), 'vamo-qr-')), 'zelle-qr.png')
      await QRCode.toFile(png, shared.zelleQr, { width: 600, margin: 4 })
      await sim.addMedia(png)
      return { VAMO_RUN: shared.payHowRun }
    },
    check: async (db, shared) => {
      const sam = await one<{ handle: string | null; zelle: string | null }>(db, `
        SELECT pr.venmo_handle AS handle, pr.zelle_qr AS zelle FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = 'sam@demo.vamoverse.app'`)
      check(sam.handle === `sam-${shared.payHowRun}`, `Venmo handle is ${sam.handle}`)
      check(sam.zelle === shared.zelleQr, `Zelle QR stored as ${sam.zelle}`)
      return `@${sam.handle}; Zelle QR read from the photo and stored`
    },
  },
  {
    name: 'A parent sees How to pay for a Venmo lesson, copies the amount, saves the Zelle QR and says they paid (S5)',
    test: 'Journeys/test40_ParentSaysTheyPaidByVenmo',
    prepare: async (db, shared, sim) => {
      const owed = await leoOwedLesson(db)
      await db.query(`UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, not_received_at = NULL WHERE id = $1`, [owed.bookingId])
      shared.owedLesson = owed
      await sim.grant('photos-add', NATIVE_APP_ID)
      return { VAMO_OWED_BOOKING_ID: owed.bookingId }
    },
    check: async (db, shared) => {
      const row = await one<{ method: string | null; cents: number | null }>(db, `SELECT sent_method AS method, sent_cents AS cents FROM bookings WHERE id = $1`, [shared.owedLesson!.bookingId])
      check(row.method === 'venmo' && row.cents === 3500, `Sent claim is ${JSON.stringify(row)}`)
      return 'Dave told Alex he paid $35 by Venmo'
    },
  },
  {
    name: 'The coach sees "says they paid" on the roster with Got it and no Not yet (S5)',
    test: 'Journeys/test41_CoachSeesPaymentClaimOnRoster',
    prepare: async (db, shared) => {
      const owed = await leoOwedLesson(db)
      await db.query(`UPDATE bookings SET sent_method = 'venmo', sent_at = now() - interval '1 hour', sent_cents = price_cents, not_received_at = NULL WHERE id = $1`, [owed.bookingId])
      shared.owedLesson = owed
      return { VAMO_OWED_SESSION_ID: owed.sessionId, VAMO_OWED_BOOKING_ID: owed.bookingId }
    },
    check: async (db, shared) => {
      const row = await one<{ method: string | null; notReceived: Date | null; paymentStatus: string }>(db, `
        SELECT sent_method AS method, not_received_at AS "notReceived", payment_status AS "paymentStatus" FROM bookings WHERE id = $1`, [shared.owedLesson!.bookingId])
      check(row.method === 'venmo' && row.notReceived === null && row.paymentStatus === 'due', `Booking is ${JSON.stringify(row)}`)
      return 'claim still open, nothing recorded, still due'
    },
  },
  {
    name: 'A parent says they paid a camp by Venmo; the host sees it on the sign-ups and marks it paid: Paid · Venmo (S5)',
    test: 'Journeys/test42_ParentSaysSentForCamp',
    prepare: async (db, shared) => {
      const reg = await one<{ registrationId: string; eventId: string }>(db, `
        SELECT r.id AS "registrationId", r.event_id AS "eventId" FROM event_registrations r JOIN events e ON e.id = r.event_id
        WHERE e.title = 'Junior Camp' AND r.player_name = 'Mia Kim' AND r.pay_method = 'venmo' AND r.status = 'confirmed'`)
      await db.query(`UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, not_received_at = NULL WHERE id = $1`, [reg.registrationId])
      shared.miaCamp = reg
      return { VAMO_REGISTRATION_ID: reg.registrationId, VAMO_EVENT_ID: reg.eventId }
    },
    check: async (db, shared) => {
      const row = await one<{ method: string | null; paymentStatus: string; payMethod: string | null; cents: number }>(db, `
        SELECT sent_method AS method, payment_status AS "paymentStatus", pay_method AS "payMethod", paid_external_cents AS cents FROM event_registrations WHERE id = $1`, [shared.miaCamp!.registrationId])
      check(row.method === null && row.paymentStatus === 'paid_external' && row.payMethod === 'venmo' && row.cents > 0, `Sign-up is ${JSON.stringify(row)}`)
      return `Mia: said paid by Venmo, the host saw it and marked $${row.cents / 100} paid (Paid · Venmo)`
    },
  },
  {
    name: 'A player whose card payment failed sees Pay by card first, then the other ways to pay (S5)',
    test: 'Journeys/test43_PlayerSeesCardFirst',
    prepare: async (db, shared) => {
      const failed = await one<{ id: string }>(db, `
        SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
        WHERE b.player_name = 'Maya Chen' AND b.pay_method = 'card' AND b.payment_status = 'failed' AND s.starts_at < now()
        ORDER BY s.starts_at DESC LIMIT 1`)
      shared.failedLesson = failed.id
      return { VAMO_FAILED_BOOKING_ID: failed.id }
    },
    check: async (db, shared) => {
      const row = await one<{ paymentStatus: string }>(db, `SELECT payment_status AS "paymentStatus" FROM bookings WHERE id = $1`, [shared.failedLesson])
      check(row.paymentStatus === 'failed', `Booking is ${row.paymentStatus}`)
      return 'card first, then Venmo; nothing changed'
    },
  },
  {
    name: 'A parent who chose Zelle sees the Zelle QR first and says they paid by Zelle (S5)',
    test: 'Journeys/test44_ParentSaysSentByZelle',
    prepare: async (db, shared) => {
      const lesson = await one<{ id: string }>(db, `
        SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
        WHERE b.player_name = 'Leo Kim' AND b.pay_method = 'zelle' AND b.payment_status = 'due' AND b.status = 'confirmed'
        ORDER BY s.starts_at LIMIT 1`)
      await db.query(`UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, not_received_at = NULL WHERE id = $1`, [lesson.id])
      shared.zelleLesson = lesson.id
      return { VAMO_ZELLE_BOOKING_ID: lesson.id }
    },
    check: async (db, shared) => {
      const row = await one<{ method: string | null }>(db, `SELECT sent_method AS method FROM bookings WHERE id = $1`, [shared.zelleLesson])
      check(row.method === 'zelle', `Sent claim is ${row.method}`)
      return 'Zelle first; Dave told Alex he paid by Zelle'
    },
  },
  {
    name: 'The coach sees a claim on the Money tab with Got it and no Not yet (S5)',
    test: 'Journeys/test45_CoachSeesPaymentClaimOnMoney',
    prepare: async (db, shared) => {
      const owed = await leoOwedLesson(db)
      const alex = await alexInfo(db)
      await db.query(`UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL WHERE provider_id = $1 AND id <> $2`, [alex.providerId, owed.bookingId])
      await db.query(`UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL`)
      await db.query(`UPDATE bookings SET sent_method = 'venmo', sent_at = now() - interval '1 hour', sent_cents = price_cents, not_received_at = NULL WHERE id = $1`, [owed.bookingId])
      shared.owedLesson = owed
      const claim = await one<{ cents: number; player: string }>(db, `SELECT price_cents AS cents, player_name AS player FROM bookings WHERE id = $1`, [owed.bookingId])
      check(claim.cents > 0 && claim.cents < 100000 && claim.cents % 100 === 0, `The claim amount ${claim.cents} is not whole dollars below $1,000`)
      return { VAMO_CLAIM_AMOUNT: `$${claim.cents / 100}`, VAMO_CLAIM_PLAYER: claim.player.split(' ')[0], VAMO_CLAIM_METHOD: 'Venmo' }
    },
    check: async (db, shared) => {
      const row = await one<{ method: string | null; notReceived: Date | null }>(db, `SELECT sent_method AS method, not_received_at AS "notReceived" FROM bookings WHERE id = $1`, [shared.owedLesson!.bookingId])
      check(row.method === 'venmo' && row.notReceived === null, `Booking is ${JSON.stringify(row)}`)
      return 'Claim still open on Money; nothing recorded'
    },
  },
  {
    name: 'The host switches a camper to another option with a full refund (the policy gives 100%, so there is no separate Per policy); the parent sees Moved to and How to pay at the full price',
    test: 'Journeys/test46_HostSwitchesSignup',
    prepare: async (db, shared) => {
      const reg = await one<{ registrationId: string; eventId: string; playerId: string }>(db, `
        SELECT r.id AS "registrationId", r.event_id AS "eventId", r.player_id AS "playerId" FROM event_registrations r JOIN events e ON e.id = r.event_id
        WHERE e.title = 'Junior Camp' AND r.player_name = 'Mia Kim' AND r.status = 'confirmed'`)
      await db.query(`UPDATE event_registrations SET sent_method = 'venmo', sent_at = now() - interval '1 day', sent_cents = price_cents, not_received_at = NULL WHERE id = $1 AND payment_status = 'due'`, [reg.registrationId])
      const target = await one<{ id: string; label: string; price: number }>(db, `
        SELECT id, label, CASE WHEN early_until IS NOT NULL AND early_until >= current_date THEN early_price_cents ELSE price_cents END AS price
        FROM event_options WHERE event_id = $1 AND label = 'Whole week'`, [reg.eventId])
      shared.miaSwitch = { registrationId: reg.registrationId, playerId: reg.playerId, optionId: target.id, priceCents: target.price }
      return { VAMO_REGISTRATION_ID: reg.registrationId, VAMO_EVENT_ID: reg.eventId, VAMO_TARGET: target.label, VAMO_TARGET_PRICE: `$${target.price / 100}` }
    },
    check: async (db, shared) => {
      const s = shared.miaSwitch!
      const old = await one<{ status: string }>(db, `SELECT status FROM event_registrations WHERE id = $1`, [s.registrationId])
      check(old.status === 'cancelled', `Old sign-up is ${old.status}`)
      const fresh = await one<{ id: string; status: string; paymentStatus: string; payMethod: string | null; priceCents: number }>(db, `
        SELECT id, status, payment_status AS "paymentStatus", pay_method AS "payMethod", price_cents AS "priceCents" FROM event_registrations
        WHERE option_id = $1 AND player_id = $2 AND status = 'confirmed'`, [s.optionId, s.playerId])
      check(fresh.paymentStatus === 'due' && fresh.payMethod === 'venmo' && fresh.priceCents === s.priceCents, `New sign-up is ${JSON.stringify(fresh)}`)
      return `old sign-up cancelled; new one confirmed at $${fresh.priceCents / 100}, due, no method yet`
    },
  },
  {
    name: 'The host cancels the camp; a Venmo payer is listed to refund directly; the host taps Refund sent and the family sees it',
    test: 'Journeys/test47_CancelCampRefundSent',
    prepare: async (db, shared) => {
      const reg = await one<{ registrationId: string; eventId: string; price: number }>(db, `
        SELECT r.id AS "registrationId", r.event_id AS "eventId", r.price_cents AS price FROM event_registrations r JOIN events e ON e.id = r.event_id
        WHERE e.title = 'Junior Camp' AND r.player_name = 'Mia Kim' AND r.status = 'confirmed'`)
      await db.query(`UPDATE event_registrations SET payment_status = 'paid_external', pay_method = 'venmo', paid_external_cents = price_cents, paid_external_at = now(),
        balance_due_cents = NULL, sent_method = NULL, sent_at = NULL, sent_cents = NULL, not_received_at = NULL WHERE id = $1`, [reg.registrationId])
      await db.query(`UPDATE refunds_due SET sent_at = now() WHERE sent_at IS NULL AND registration_id IN (SELECT id FROM event_registrations WHERE event_id = $1)`, [reg.eventId])
      shared.campCancel = { registrationId: reg.registrationId, eventId: reg.eventId }
      return { VAMO_EVENT_ID: reg.eventId, VAMO_REGISTRATION_ID: reg.registrationId, VAMO_PAID: `$${reg.price / 100}` }
    },
    check: async (db, shared) => {
      const c = shared.campCancel!
      const event = await one<{ status: string }>(db, `SELECT status FROM events WHERE id = $1`, [c.eventId])
      check(event.status === 'cancelled', `Event is ${event.status}`)
      const due = await one<{ open: number; sent: number }>(db, `
        SELECT count(*) FILTER (WHERE sent_at IS NULL)::int AS open, count(*) FILTER (WHERE sent_at IS NOT NULL)::int AS sent FROM refunds_due WHERE registration_id = $1`, [c.registrationId])
      check(due.open === 0 && due.sent >= 1, `Refunds due for Mia: ${JSON.stringify(due)}`)
      return 'camp cancelled; Mia listed to refund directly by Venmo; Refund sent recorded; the family sees it'
    },
  },
  {
    name: 'Text typed and saved at once keeps every character: a multi-line description, the message box, the cancel reason',
    test: 'Journeys/test48_TypedTextIsSavedExactly',
    prepare: async (db, shared) => {
      const run = `Zq${String(Date.now()).slice(-7)}`
      const event = await one<{ id: string; description: string | null }>(db, `
        SELECT e.id, e.description FROM events e JOIN providers p ON p.id = e.creator_provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND e.status <> 'cancelled' ORDER BY e.created_at LIMIT 1`)
      const thread = await one<{ id: string }>(db, `
        SELECT c.id FROM conversations c JOIN providers p ON p.id = c.provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' ORDER BY c.created_at LIMIT 1`)
      const session = await one<{ id: string }>(db, `
        SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day' ORDER BY s.starts_at LIMIT 1`)
      const caps = await db.query<{ id: string; capacity: number | null }>(`SELECT id, capacity FROM event_options WHERE event_id = $1 ORDER BY id`, [event.id])
      shared.typed = { run, eventId: event.id, threadId: thread.id, sessionId: session.id, caps: JSON.stringify(caps.rows), description: event.description ?? '' }
      return { VAMO_RUN: run, VAMO_EVENT_ID: event.id, VAMO_THREAD_ID: thread.id, VAMO_SESSION_ID: session.id }
    },
    check: async (db, shared) => {
      const t = shared.typed!
      const event = await one<{ description: string | null }>(db, `SELECT description FROM events WHERE id = $1`, [t.eventId])
      const saved = event.description ?? ''
      const typed = `Exact ${t.run}`
      check(saved.includes(typed) && saved.replace(` ${typed}`, '').replace(typed, '').trim() === t.description.trim(), `Description changed beyond the typed text: ${JSON.stringify(saved)}`)
      const caps = await db.query<{ id: string; capacity: number | null }>(`SELECT id, capacity FROM event_options WHERE event_id = $1 ORDER BY id`, [t.eventId])
      check(JSON.stringify(caps.rows) === t.caps, `Saving the description changed the group spots: ${t.caps} -> ${JSON.stringify(caps.rows)}`)
      const message = await one<{ body: string }>(db, `SELECT body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.threadId])
      check(message.body === `Exact ${t.run}`, `Message lost characters: ${JSON.stringify(message.body)}`)
      const session = await one<{ reason: string | null }>(db, `SELECT cancel_reason AS reason FROM sessions WHERE id = $1`, [t.sessionId])
      check(session.reason === `Rain ${t.run}`, `Cancel reason lost characters: ${JSON.stringify(session.reason)}`)
      return `description, message and cancel reason all end with ${t.run}`
    },
  },
  {
    name: 'Coach adds a junior to every week of a lesson with several ways to pay; the parent is asked to confirm',
    test: 'Journeys/test49_CoachAddsJuniorEveryWeek',
    prepare: async (db, shared) => {
      const slot = await freeSession(db, `o.title = 'Junior Development (10–14)'`)
      shared.juniorSlot = slot.id
      return { VAMO_SESSION_ID: slot.id }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ status: string }>(`
        SELECT b.status FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN sessions first ON first.id = $1
        WHERE b.offering_id = first.offering_id AND b.player_name = 'Leo Kim' AND s.starts_at >= first.starts_at ORDER BY s.starts_at`, [shared.juniorSlot])
      check(rows.length > 1, `Leo is on ${rows.length} week(s)`)
      check(rows.every((r) => r.status === 'invited'), `Statuses: ${rows.map((r) => r.status).join(', ')}`)
      return `Leo invited to ${rows.length} weeks; Dave has to confirm`
    },
  },
  {
    name: 'The parent picks How will you pay? on the invite, confirms all, and sees the booked summary with Venmo first (invite pay method)',
    test: 'Journeys/test50_ParentPicksHowToPayAndConfirmsAll',
    prepare: async (db, shared) => {
      check(shared.juniorSlot, 'Needs the invites from journey 49 (run 49 first)')
      const first = await one<{ id: string }>(db, `
        SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN sessions slot ON slot.id = $1
        WHERE b.offering_id = slot.offering_id AND b.player_name = 'Leo Kim' AND b.status = 'invited' AND s.starts_at >= slot.starts_at
        ORDER BY s.starts_at LIMIT 1`, [shared.juniorSlot])
      return { VAMO_BOOKING_ID: first.id }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ status: string; method: string | null }>(`
        SELECT b.status, b.pay_method AS method FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN sessions slot ON slot.id = $1
        WHERE b.offering_id = slot.offering_id AND b.player_name = 'Leo Kim' AND s.starts_at >= slot.starts_at`, [shared.juniorSlot])
      check(rows.length > 1 && rows.every((r) => r.status === 'confirmed' && r.method === 'venmo'), `Leo's weeks: ${JSON.stringify(rows)}`)
      return `${rows.length} weeks confirmed, all paid by Venmo`
    },
  },
  {
    name: 'Coach turns on the camp sign-up deadline and clears Min age; Save lands on the camp page and both stick (round 6)',
    test: 'Journeys/test51_CoachSetsDeadlineAndClearsMinAge',
    prepare: async (db, shared) => {
      const camp = await one<{ id: string }>(db, `
        SELECT e.id FROM events e JOIN providers p ON p.id = e.creator_provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND e.status = 'published' ORDER BY (e.kind = 'camp') DESC, e.created_at DESC LIMIT 1`)
      await db.query(`UPDATE events SET age_min = 8, signup_deadline = NULL WHERE id = $1`, [camp.id])
      shared.deadlineCamp = camp.id
      return { VAMO_EVENT_ID: camp.id }
    },
    check: async (db, shared) => {
      const row = await one<{ ageMin: number | null; deadline: Date | null; expected: Date }>(db, `
        SELECT e.age_min AS "ageMin", e.signup_deadline AS deadline,
          ((SELECT min(d.date) FROM event_days d WHERE d.event_id = e.id) - 1 + time '23:59') AT TIME ZONE e.timezone AS expected
        FROM events e WHERE e.id = $1`, [shared.deadlineCamp])
      check(row.ageMin === null, `Min age is ${row.ageMin}`)
      check(row.deadline !== null && row.deadline.getTime() === row.expected.getTime(), `Deadline is ${row.deadline?.toISOString()}, expected ${row.expected.toISOString()}`)
      return `Min age cleared; deadline ${row.deadline!.toISOString()} (11:59 PM the day before the first day)`
    },
  },
  {
    name: 'Coach stops a series from the menu at the top; a message shows and the Lessons list opens (round 6)',
    test: 'Journeys/test52_CoachStopsSeriesFromItsMenu',
    prepare: async (db, shared) => {
      const pick = await one<{ offeringId: string; sessionId: string }>(db, `
        SELECT o.id AS "offeringId", s.id AS "sessionId" FROM offerings o JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id
        JOIN sessions s ON s.offering_id = o.id
        WHERE u.email = 'alex@demo.vamoverse.app' AND o.status = 'active' AND o.kind <> 'hitting' AND o.repeat_weekdays IS NOT NULL
          AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day'
        ORDER BY o.created_at DESC, s.starts_at LIMIT 1`)
      shared.stoppedOffering = pick.offeringId
      return { VAMO_SESSION_ID: pick.sessionId }
    },
    check: async (db, shared) => {
      const row = await one<{ status: string }>(db, `SELECT status FROM offerings WHERE id = $1`, [shared.stoppedOffering])
      check(row.status === 'archived', `Series is ${row.status}`)
      return 'series stopped from its menu'
    },
  },
  {
    name: 'A parent taps Sign up another child and gets the same sign-up form with nobody picked (round 6)',
    test: 'Journeys/test53_ParentSignsUpAnotherChild',
    prepare: async (db) => {
      const reg = await one<{ id: string; title: string }>(db, `
        SELECT r.id, e.title FROM event_registrations r JOIN events e ON e.id = r.event_id
        WHERE r.player_name = 'Kai Ito' AND r.status = 'confirmed' ORDER BY r.created_at LIMIT 1`)
      return { VAMO_REGISTRATION_ID: reg.id, VAMO_EVENT_TITLE: reg.title }
    },
    check: async () => 'the sign-up form reopened for the same event with nobody selected',
  },
  {
    name: 'The student page shows one Coming up section with server text, not a second Lessons list (server comingUp)',
    test: 'Journeys/test54_StudentPageShowsComingUpOnce',
    prepare: async (db) => {
      const maya = await one<{ id: string }>(db, `
        SELECT pl.id FROM players pl JOIN bookings b ON b.player_id = pl.id JOIN sessions s ON s.id = b.session_id
        WHERE pl.display_name = 'Maya Chen' AND s.starts_at > now() AND b.status IN ('confirmed','held','invited') LIMIT 1`)
      return { VAMO_PLAYER_ID: maya.id }
    },
    check: async () => 'Coming up section with its rows; no duplicate Lessons list',
  },
  {
    name: 'A slot that clashes with a booked lesson shows the coach-busy text and no Book button (website coach list)',
    test: 'Journeys/test55_BusySlotHasNoBookButton',
    prepare: async (db) => {
      const booked = await one<{ startsAt: Date; endsAt: Date; providerId: string }>(db, `
        SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.provider_id AS "providerId" FROM sessions s
        JOIN bookings b ON b.session_id = s.id AND b.status = 'confirmed' JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day' ORDER BY s.starts_at LIMIT 1`)
      const slot = await one<{ id: string }>(db, `
        SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
        WHERE s.provider_id = $1 AND s.capacity = 1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public' AND s.starts_at > now() + interval '1 day'
          AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) ORDER BY s.starts_at LIMIT 1`, [booked.providerId])
      await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [slot.id, booked.startsAt, booked.endsAt])
      return { VAMO_SESSION_ID: slot.id }
    },
    check: async () => 'busy text shown, no Book button',
  },
  {
    name: 'Camp edit: clear Min age, turn on the deadline, change a group\'s spots with the number pad open, Save from the top; the app stays responsive (freeze in the coach\'s round)',
    test: 'Journeys/test56_CampSaveFromTopWithKeypadOpen',
    prepare: async (db, shared) => {
      const camp = await one<{ id: string }>(db, `
        SELECT e.id FROM events e JOIN providers p ON p.id = e.creator_provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND e.kind = 'camp' AND e.status = 'published' ORDER BY e.created_at LIMIT 1`)
      await db.query(`UPDATE events SET age_min = 8, signup_deadline = NULL WHERE id = $1`, [camp.id])
      const option = await one<{ id: string }>(db, `SELECT id FROM event_options WHERE event_id = $1 ORDER BY position, id LIMIT 1`, [camp.id])
      await db.query(`UPDATE event_options SET capacity = 3 WHERE id = $1`, [option.id])
      shared.freezeOption = option.id
      await db.query(`UPDATE event_registrations SET status = 'cancelled' WHERE event_id = $1 AND status = 'waitlisted'`, [camp.id])
      shared.freezeCamp = camp.id
      return { VAMO_EVENT_ID: camp.id }
    },
    check: async (db, shared) => {
      const row = await one<{ ageMin: number | null; deadline: Date | null; spots: number | null }>(db, `
        SELECT e.age_min AS "ageMin", e.signup_deadline AS deadline, (SELECT capacity FROM event_options WHERE id = $2) AS spots
        FROM events e WHERE e.id = $1`, [shared.freezeCamp, shared.freezeOption])
      check(row.ageMin === null && row.deadline !== null && row.spots === 4, `Saved ${JSON.stringify(row)}`)
      return 'saved (Min age cleared, deadline on, Whole week 4 spots) and the app kept responding'
    },
  },
  {
    name: 'Coach changes how a family paid on the roster; server\'s "Changed to Zelle." shows (round 7)',
    test: 'Journeys/test57_CoachChangesHowTheyPaid',
    prepare: async (db, shared) => {
      const pick = await one<{ bookingId: string; sessionId: string; player: string }>(db, `
        SELECT b.id AS "bookingId", b.session_id AS "sessionId", b.player_name AS player FROM bookings b
        JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers p ON p.id = o.provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND b.status = 'confirmed' AND s.status = 'scheduled' AND 'zelle' = ANY(o.pay_methods) AND b.payment_status IN ('due', 'paid_external')
        ORDER BY s.starts_at LIMIT 1`)
      await db.query(`UPDATE bookings SET payment_status = 'paid_external', pay_method = 'cash', sent_method = NULL, sent_at = NULL, sent_cents = NULL WHERE id = $1`, [pick.bookingId])
      shared.paidFixBooking = pick.bookingId
      return { VAMO_SESSION_ID: pick.sessionId, VAMO_PLAYER: pick.player }
    },
    check: async (db, shared) => {
      const row = await one<{ method: string; status: string }>(db, `SELECT pay_method AS method, payment_status AS status FROM bookings WHERE id = $1`, [shared.paidFixBooking])
      check(row.method === 'zelle' && row.status === 'paid_external', `Booking is ${JSON.stringify(row)}`)
      return 'changed from cash to Zelle; still paid'
    },
  },
  {
    name: 'A parent taps a camp link signed out, looks first, signs up with two kids, comes back with both ticked, sends one Venmo for the total; the coach confirms',
    test: 'Journeys/test58_ParentFromCampLinkSignsUpTwoKidsAndPaysOnce',
    prepare: async (db, shared) => {
      const camp = await one<{ id: string }>(db, `
        SELECT e.id FROM events e WHERE e.status = 'published' AND e.kind = 'camp' AND 'venmo' = ANY(e.pay_methods) AND e.audience <> 'adults'
          AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.starts_at > now())
        ORDER BY e.created_at LIMIT 1`)
      await db.query(`UPDATE event_options SET price_cents = $2, early_price_cents = NULL, early_until = NULL WHERE event_id = $1`, [camp.id, CAMP_PRICE])
      shared.visitor = { phone: freshPhone(29), run: String(Date.now()).slice(-5), eventId: camp.id }
      return { VAMO_EVENT_ID: camp.id, VAMO_PHONE: shared.visitor.phone.slice(2), VAMO_PASSWORD: DEV_PASSWORD, VAMO_RUN: shared.visitor.run,
        VAMO_TOTAL: formatMoney(2 * CAMP_PRICE) }
    },
    check: async (db, shared) => {
      const v = shared.visitor!
      const parent = await signedUp(db, v.phone)
      const { rows } = await db.query<{ player: string; method: string | null; status: string; payment: string; orderId: string | null; price: number }>(`
        SELECT r.player_name AS player, r.pay_method AS method, r.status, r.payment_status AS payment, r.order_id AS "orderId", r.price_cents AS price FROM event_registrations r
        WHERE r.event_id = $1 AND r.booked_by_user_id = $2 ORDER BY r.player_name`, [v.eventId, parent.id])
      check(rows.length === 2, `Expected two sign-ups, found ${JSON.stringify(rows)}`)
      check(rows.every((r) => r.price === CAMP_PRICE), `Each kid should be charged ${formatMoney(CAMP_PRICE)}: ${JSON.stringify(rows)}`)
      check(rows[0].orderId !== null && rows[0].orderId === rows[1].orderId, `Both kids should share one payment: ${JSON.stringify(rows)}`)
      check(rows.every((r) => r.method === 'venmo' && r.payment === 'paid_external'), `Both should be paid by Venmo after the coach confirmed: ${JSON.stringify(rows)}`)
      return rows.map((r) => `${r.player} ${r.status}/${r.payment}`).join(', ')
    },
  },
  {
    name: 'A visitor on a coach link picks a time, signs up at Book, and comes back to the same time to book it',
    test: 'Journeys/test59_VisitorBooksFromCoachLinkAfterSignUp',
    prepare: async (db, shared) => {
      const alex = await alexInfo(db)
      const session = await shownPrivateSession(db, alex.slug)
      shared.visitor = { phone: freshPhone(41), run: String(Date.now()).slice(-5), sessionId: session.id }
      return { VAMO_SLUG: alex.slug, VAMO_SESSION_ID: session.id, VAMO_PHONE: shared.visitor.phone.slice(2), VAMO_PASSWORD: DEV_PASSWORD, VAMO_RUN: shared.visitor.run }
    },
    check: async (db, shared) => {
      const user = await signedUp(db, shared.visitor!.phone)
      const { rows } = await db.query<{ sessionId: string }>(`SELECT session_id AS "sessionId" FROM bookings WHERE booked_by_user_id = $1`, [user.id])
      check(user.onboarded && rows.length === 1, `Expected one booking after sign-up, found ${rows.length}`)
      check(rows[0].sessionId === shared.visitor!.sessionId, `Booked ${rows[0].sessionId}, expected the time picked before sign-up (${shared.visitor!.sessionId})`)
      return 'signed up from the coach link and booked the time picked before sign-up'
    },
  },
  {
    name: 'Someone types a wrong number, fixes it, and signs in with "Text me a code instead"',
    test: 'Journeys/test60_TextMeACodeAfterFixingTheNumber',
    prepare: async () => ({ VAMO_WRONG_PHONE: freshPhone(53).slice(2), VAMO_PHONE: '4155550103' }),
    check: async (db) => {
      const row = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM users WHERE phone = '+14155550103'`)
      check(row.n === 1, `Expected one account for Maya, found ${row.n}`)
      return 'Maya signed in with a code after fixing the number'
    },
  },
  {
    name: 'A new coach saves the business page and gets the checklist: how you get paid, first lesson time, share your link',
    test: 'Journeys/test61_NewCoachSeesTheChecklist',
    prepare: async (_db, shared) => {
      shared.newPhone = freshPhone(67)
      return { VAMO_PHONE: shared.newPhone.slice(2), VAMO_PASSWORD: DEV_PASSWORD, VAMO_RUN: String(Date.now()).slice(-5) }
    },
    check: async (db, shared) => {
      const row = await one<{ dismissed: boolean }>(db, `
        SELECT p.setup_dismissed_at IS NOT NULL AS dismissed FROM providers p JOIN users u ON u.id = p.user_id WHERE u.phone = $1`, [shared.newPhone])
      check(row.dismissed, 'Closing the checklist card was not saved')
      return 'checklist card on Calendar right after the business page; closed with ✕'
    },
  },
  {
    name: 'A parent ticks two kids for one group lesson: one booking, one total, one "I\'ve sent it"',
    test: 'Journeys/test62_ParentBooksTwoKidsIntoOneGroupLesson',
    prepare: async (db, shared) => {
      const session = await one<{ id: string; price: number }>(db, `
        SELECT s.id, s.price_cents AS price FROM sessions s JOIN offerings o ON o.id = s.offering_id
        WHERE o.kind = 'group' AND 'venmo' = ANY(o.pay_methods) AND o.visibility = 'public' AND s.status = 'scheduled' AND s.starts_at > now() + interval '2 days'
          AND s.capacity - (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('held', 'invited', 'requested', 'confirmed', 'offered')) >= 2
          AND NOT EXISTS (SELECT 1 FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = s.id AND p.display_name IN ('Mia Kim', 'Leo Kim'))
        ORDER BY o.audience = 'adults', s.starts_at LIMIT 1`)
      await db.query(`UPDATE offerings SET audience = 'all', level_system = NULL, level_min = NULL, level_max = NULL, level_tiers = NULL
        WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [session.id])
      shared.visitor = { phone: '', run: String(session.price), sessionId: session.id }
      return { VAMO_SESSION_ID: session.id, VAMO_TOTAL: formatMoney(2 * session.price) }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ player: string; method: string | null; sent: boolean; orderId: string | null; sentCents: number | null }>(`
        SELECT b.player_name AS player, b.pay_method AS method, b.sent_at IS NOT NULL AS sent, b.order_id AS "orderId", b.sent_cents AS "sentCents" FROM bookings b
        WHERE b.session_id = $1 AND b.player_name IN ('Mia Kim', 'Leo Kim') ORDER BY b.player_name`, [shared.visitor!.sessionId])
      const sentTotal = rows.reduce((sum, r) => sum + (r.sentCents ?? 0), 0)
      check(sentTotal === 2 * Number(shared.visitor!.run), `"I've sent it" should cover ${formatMoney(2 * Number(shared.visitor!.run))}, recorded ${formatMoney(sentTotal)}`)
      check(rows.length === 2, `Expected Mia and Leo booked, found ${JSON.stringify(rows)}`)
      check(rows[0].orderId !== null && rows[0].orderId === rows[1].orderId, `Both kids should share one payment: ${JSON.stringify(rows)}`)
      check(rows.every((r) => r.sent), `One "I've sent it" should cover both: ${JSON.stringify(rows)}`)
      return rows.map((r) => `${r.player} ${r.method}${r.sent ? ' sent' : ''}`).join(', ')
    },
  },
  {
    name: 'A visitor on a coach link signs in to an existing account at Book and lands back on the same time',
    test: 'Journeys/test63_VisitorSignsInAndKeepsTheTime',
    prepare: async (db, shared) => {
      const alex = await alexInfo(db)
      const session = await shownPrivateSession(db, alex.slug)
      const before = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE u.phone = '+14155550104'`)
      shared.visitor = { phone: '+14155550104', run: String(before.n), sessionId: session.id }
      return { VAMO_SLUG: alex.slug, VAMO_SESSION_ID: session.id, VAMO_PHONE: '4155550104', VAMO_PASSWORD: DEV_PASSWORD }
    },
    check: async (db, shared) => {
      const after = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE u.phone = '+14155550104'`)
      check(after.n === Number(shared.visitor!.run) + 1, `Expected one new booking for Sarah, found ${after.n - Number(shared.visitor!.run)}`)
      const latest = await one<{ sessionId: string }>(db, `
        SELECT b.session_id AS "sessionId" FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE u.phone = '+14155550104' ORDER BY b.created_at DESC LIMIT 1`)
      check(latest.sessionId === shared.visitor!.sessionId, `Booked ${latest.sessionId}, expected the time picked before sign-in (${shared.visitor!.sessionId})`)
      return 'Sarah signed in at Book and booked the same time'
    },
  },
  {
    name: 'A new coach with a child signs up from a camp link, saves the Business page, and lands back on the camp with the child ticked',
    test: 'Journeys/test64_CoachFromLinkReturnsAfterBusiness',
    prepare: async (db, shared) => {
      const camp = await one<{ id: string }>(db, `
        SELECT e.id FROM events e WHERE e.status = 'published' AND e.kind = 'camp' AND e.audience <> 'adults'
          AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.starts_at > now())
        ORDER BY e.created_at LIMIT 1`)
      shared.visitor = { phone: freshPhone(79), run: String(Date.now()).slice(-5), eventId: camp.id }
      return { VAMO_EVENT_ID: camp.id, VAMO_PHONE: shared.visitor.phone.slice(2), VAMO_PASSWORD: DEV_PASSWORD, VAMO_RUN: shared.visitor.run }
    },
    check: async (db, shared) => {
      const v = shared.visitor!
      const user = await signedUp(db, v.phone)
      const row = await one<{ coach: boolean; kids: number }>(db, `
        SELECT EXISTS (SELECT 1 FROM providers p WHERE p.user_id = $1) AS coach,
               (SELECT count(*)::int FROM players pl WHERE pl.guardian_user_id = $1 AND pl.display_name = $2) AS kids`, [user.id, `Zoe ${v.run}`])
      check(user.onboarded && row.coach && row.kids === 1, `Expected a set-up coach with Zoe ${v.run}, found ${JSON.stringify(row)}`)
      return `coach set up with Zoe ${v.run}, back on the camp with her ticked`
    },
  },
  {
    name: 'The server says setup isn\'t finished: the app goes to setup and comes back to the same lesson',
    test: 'Journeys/test65_SetupRequiredGoesToSetupAndBack',
    prepare: async (db) => {
      const session = await freeSession(db, `o.kind = 'hitting' AND 'card' = ANY(o.pay_methods)`)
      return { VAMO_SESSION_ID: session.id }
    },
    check: async (db) => {
      const row = await one<{ onboarded: boolean }>(db, `SELECT onboarded_at IS NOT NULL AS onboarded FROM users WHERE email = 'maya@demo.vamoverse.app'`)
      check(row.onboarded, 'Maya should be set up again')
      return 'setup_required sent Maya to setup and back to the same lesson'
    },
  },
  {
    name: 'A short-lived sign-in is refreshed in the background and the person stays signed in',
    test: 'Journeys/test66_ShortTokenIsRefreshed',
    check: async () => {
      const port = Number(process.env.E2E_NATIVE_PORT || 3101)
      const response = await fetch(`http://localhost:${port}/api/dev/refreshes`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.VAMO_DEV_KEY ? { 'x-vamo-dev-key': process.env.VAMO_DEV_KEY } : {}) },
        body: JSON.stringify({ email: 'ken@demo.vamoverse.app' }),
      })
      const body = await response.json() as { data?: { count?: number }; count?: number }
      const count = body.data?.count ?? body.count ?? 0
      check(count >= 1, `Expected at least one refresh, found ${count}`)
      return `refreshed ${count} time${count === 1 ? '' : 's'} and stayed signed in`
    },
  },
  {
    name: 'An expired token left on the phone leads to sign-in, then to the link that was opened',
    test: 'Journeys/test67_StaleTokenGoesToSignInThenTheLink',
    prepare: async () => ({ VAMO_PHONE: '4155550103', VAMO_PASSWORD: DEV_PASSWORD }),
    check: async () => 'stale token: signed out with a notice, signed in, landed on Messages',
  },
  {
    name: 'After a reinstall, a token left in the Keychain is dropped and the app starts at sign-in',
    test: 'Journeys/test68_ReinstallStartsAtSignIn',
    check: async () => 'reinstall: old token dropped, straight to sign-in',
  },
  {
    name: 'A coach whose phone is in another time zone still gets the lesson day, hour and weekday in the coach\'s own zone',
    test: 'Journeys/test69_LessonDaysStayInTheCoachsZone',
    prepare: async (db, shared) => {
      const alex = await alexInfo(db)
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: alex.timezone }).format(new Date(Date.now() + 9 * 86_400_000))
      shared.awayRun = date
      return { VAMO_DATE: date, VAMO_TIME: '06:00' }
    },
    check: async (db, shared) => {
      const alex = await alexInfo(db)
      const row = await one<{ day: string; hour: string; dow: string }>(db, `
        SELECT to_char(s.starts_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day, to_char(s.starts_at AT TIME ZONE $2, 'HH24:MI') AS hour,
               trim(to_char(s.starts_at AT TIME ZONE $2, 'Dy')) AS dow
        FROM sessions s JOIN offerings o ON o.id = s.offering_id
        WHERE o.provider_id = $1 ORDER BY o.created_at DESC, s.starts_at LIMIT 1`, [alex.providerId, alex.timezone])
      const want = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${shared.awayRun}T12:00:00Z`))
      check(row.day === shared.awayRun && row.hour === '06:00' && row.dow === want,
        `Phone on UTC+14 saved the lesson as ${row.day} ${row.hour} (${row.dow}); the coach picked ${shared.awayRun} 06:00 (${want}) in ${alex.timezone}`)
      return `phone on UTC+14: saved ${row.day} 06:00 ${row.dow} in the coach's zone`
    },
  },
  {
    name: 'A parent on a camp sign-up adds a child in Family and comes straight back with the child ticked',
    test: 'Journeys/test70_ParentAddsChildFromCampAndComesBack',
    prepare: async (db, shared) => {
      const camp = await one<{ id: string }>(db, `
        SELECT e.id FROM events e WHERE e.status = 'published' AND e.kind = 'camp' AND e.audience <> 'adults'
          AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.starts_at > now())
        ORDER BY e.created_at LIMIT 1`)
      shared.childRun = String(Date.now()).slice(-5)
      return { VAMO_EVENT_ID: camp.id, VAMO_RUN: shared.childRun }
    },
    check: async (db, shared) => {
      const row = await one<{ n: number }>(db, `
        SELECT count(*)::int AS n FROM players pl JOIN users u ON u.id = pl.guardian_user_id
        WHERE u.email = 'dave@demo.vamoverse.app' AND pl.display_name = $1`, [`Ava ${shared.childRun}`])
      check(row.n === 1, `Expected Dave's new child Ava ${shared.childRun}, found ${row.n}`)
      return `Ava ${shared.childRun} added from the camp and ticked on return`
    },
  },
  {
    name: 'A coach answers To do on the calendar: a claim offers Got it and no Not yet, Turn down asks in the card and Back sends nothing; then lets a player in',
    test: 'Journeys/test71_CoachClearsToDoOnTheCalendar',
    prepare: async (db, shared) => {
      const request = await one<{ id: string }>(db, `
        SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers p ON p.id = b.provider_id JOIN users u ON u.id = p.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND b.status = 'requested' AND s.status = 'scheduled' AND s.starts_at > now()
        ORDER BY s.starts_at, b.created_at LIMIT 1`)
      shared.requestId = request.id
      return {}
    },
    check: async (db, shared) => {
      const row = await one<{ status: string }>(db, `SELECT status FROM bookings WHERE id = $1`, [shared.requestId])
      check(row.status !== 'requested', `Expected the request to be let in, still ${row.status}`)
      return `The join request is ${row.status}; Turn down asked first and Back sent nothing`
    },
  },
  {
    name: 'A wrong password is shown under the field and clears while retyping; then the person changes the password from Me',
    test: 'Journeys/test72_WrongPasswordThenChangeItFromMe',
    prepare: async (db, shared) => {
      const ken = await one<{ email: string | null; notifyEmail: boolean }>(db, `SELECT email, notify_email AS "notifyEmail" FROM users WHERE phone = '+14155550107'`)
      if (shared.kenEmail === undefined) { shared.kenEmail = ken.email; shared.kenNotifyEmail = ken.notifyEmail }
      await db.query(`UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE email = 'alex@demo.vamoverse.app'), email = NULL WHERE phone = '+14155550107'`)
      const before = await one<{ hash: string }>(db, `SELECT password_hash AS hash FROM users WHERE phone = '+14155550107'`)
      shared.oldHash = before.hash
      return { VAMO_PHONE: '4155550107', VAMO_PASSWORD: DEV_PASSWORD, VAMO_NEW_PASSWORD: 'Baseline-lob-4410', VAMO_EMAIL: `ken.${Date.now().toString(36)}@example.com` }
    },
    check: async (db, shared) => {
      const row = await one<{ hash: string; email: string | null; notifyEmail: boolean }>(db, `SELECT password_hash AS hash, email, notify_email AS "notifyEmail" FROM users WHERE phone = '+14155550107'`)
      check(row.hash !== shared.oldHash, 'Password not changed')
      check(row.email === null, `Expected the email removed, found ${row.email}`)
      check(!row.notifyEmail, 'Email updates still on with no email')
      await db.query(`UPDATE users SET password_hash = $1, email = $2, notify_email = $3 WHERE phone = '+14155550107'`, [shared.oldHash, shared.kenEmail ?? null, shared.kenNotifyEmail ?? false])
      return 'Ken saved then removed an email, saw the wrong-password message by the field, signed in, and changed the password from Me'
    },
  },
  {
    name: 'A parent sees each bill once on Home, as a To do pay card, and Pay opens it',
    test: 'Journeys/test73_ParentSeesEachBillOnceInToDo',
    check: async () => 'pay cards on Home, no second to-pay list',
  },
  {
    name: 'A player sees their @username in Me, sets Who can find me to No one, gets the taken-username error, then picks a new username',
    test: 'Journeys/test74_PlayerEditsNameUsernameAndWhoCanFindMe',
    prepare: async (db, shared) => {
      const maya = await one<{ username: string; find: string | null }>(db, `SELECT username, find_visibility AS find FROM users WHERE email = 'maya@demo.vamoverse.app'`)
      shared.mayaMe = { run: Date.now().toString(36).slice(-6), username: maya.username === 'mayachen' ? maya.username : 'mayachen', find: maya.find }
      await db.query(`UPDATE users SET username = 'mayachen', find_visibility = 'everyone' WHERE email = 'maya@demo.vamoverse.app'`)
      return { VAMO_RUN: shared.mayaMe.run }
    },
    check: async (db, shared) => {
      const row = await one<{ username: string; find: string | null }>(db, `SELECT username, find_visibility AS find FROM users WHERE email = 'maya@demo.vamoverse.app'`)
      await db.query(`UPDATE users SET username = $1, find_visibility = $2 WHERE email = 'maya@demo.vamoverse.app'`, [shared.mayaMe!.username, shared.mayaMe!.find])
      check(row.find === 'none', `Expected Who can find me = none, found ${row.find}`)
      check(row.username === `maya_${shared.mayaMe!.run}`, `Expected @maya_${shared.mayaMe!.run}, found @${row.username}`)
      return `find_visibility none; @alexrivera refused as taken; @${row.username} saved (then restored)`
    },
  },
  {
    name: 'A coach finds Students · N in Me, searches Students by @username, and edits prices and credentials behind Edit profile',
    test: 'Journeys/test75_CoachMeHasStudentsAndEditProfile',
    check: async () => 'Me tiles; Students found @mayachen; Lessons and prices holds rows and Add; Credentials holds Add',
  },
  {
    name: 'A paid hitter finds Players · N in Me and Hitting and prices behind Edit profile',
    test: 'Journeys/test76_HitterMeHasPaidHittingAndPlayers',
    check: async () => 'Players page; Hitting and prices page with Add a price',
  },
  {
    name: 'A player adds a profile photo from Photos; it is saved as a JPEG',
    test: 'Journeys/test77_PlayerSetsAPhoto',
    prepare: async (db, _shared, sim) => {
      await db.query(`UPDATE users SET avatar_url = NULL WHERE email = 'maya@demo.vamoverse.app'`)
      const png = join(mkdtempSync(join(tmpdir(), 'vamo-photo-')), 'profile.png')
      await QRCode.toFile(png, `vamo-profile-${Date.now()}`, { width: 600, margin: 4 })
      await sim.addMedia(png)
      return {}
    },
    check: async (db) => {
      const row = await one<{ url: string | null; type: string | null }>(db, `
        SELECT u.avatar_url AS url, p.content_type AS type FROM users u LEFT JOIN photos p ON '/api/photos/' || p.id = u.avatar_url
        WHERE u.email = 'maya@demo.vamoverse.app'`)
      check(Boolean(row.url?.startsWith('/api/photos/')), `Expected a photo, found ${row.url}`)
      check(row.type === 'image/jpeg', `Expected a JPEG, found ${row.type}`)
      return `photo ${row.url} saved as ${row.type}`
    },
  },
  {
    name: 'A player removes their profile photo after confirming',
    test: 'Journeys/test78_PlayerRemovesTheirPhoto',
    prepare: async (db) => {
      const maya = await one<{ id: string; url: string | null }>(db, `SELECT id, avatar_url AS url FROM users WHERE email = 'maya@demo.vamoverse.app'`)
      if (!maya.url) {
        const id = `pho_${randomUUID().replaceAll('-', '')}`
        await db.query(`INSERT INTO photos (id, user_id, player_id, content_type, bytes) VALUES ($1, $2, NULL, 'image/jpeg', $3)`, [id, maya.id, Buffer.from('placeholder')])
        await db.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [maya.id, `/api/photos/${id}`])
      }
      return {}
    },
    check: async (db) => {
      const row = await one<{ url: string | null }>(db, `SELECT avatar_url AS url FROM users WHERE email = 'maya@demo.vamoverse.app'`)
      check(row.url === null, `Expected no photo, found ${row.url}`)
      return 'photo removed'
    },
  },
  {
    name: 'A player views a hitter’s photo large from his public page without edit options',
    test: 'Journeys/test78b_PlayerViewsAProvidersPhotoLarge',
    prepare: async (db) => {
      const sam = await one<{ id: string; url: string | null }>(db, `SELECT id, avatar_url AS url FROM users WHERE email = 'sam@demo.vamoverse.app'`)
      if (!sam.url) throw new Error("Sam has no seeded photo; reseed the lane before running test78b")
      return {}
    },
    check: async () => "Sam’s photo sheet with no Take photo or Remove photo",
  },
  {
    name: 'A coach changes a private lesson price in a small sheet from Edit profile → Lessons, and the prices page opens the same sheet',
    test: 'Journeys/test79_CoachChangesAPriceFromLessonsAndPrices',
    prepare: async (db, shared) => {
      const { rows } = await db.query<{ id: string; price: number }>(`
        SELECT o.id, o.price_cents AS price FROM offerings o JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND o.kind = 'private'`)
      shared.privatePrices = rows
      shared.newPrice = 91 + Math.floor(Math.random() * 8)
      return { VAMO_PRICE: String(shared.newPrice) }
    },
    check: async (db, shared) => {
      const { rows } = await db.query<{ id: string; price: number }>(`
        SELECT o.id, o.price_cents AS price FROM offerings o JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
        WHERE u.email = 'alex@demo.vamoverse.app' AND o.kind = 'private'`)
      for (const before of shared.privatePrices ?? []) await db.query(`UPDATE offerings SET price_cents = $2 WHERE id = $1`, [before.id, before.price])
      const changed = rows.filter((r) => r.price === (shared.newPrice ?? 0) * 100)
      check(changed.length === 1, `Expected one private lesson at $${shared.newPrice}, found ${changed.length}`)
      return `private lesson ${changed[0].id} priced $${shared.newPrice} from the sheet (then restored); prices page sheet checked`
    },
  },
  {
    name: 'A player sees You’re booked on a coach’s page for a full lesson they are in',
    test: 'Journeys/test80_PlayerSeesYoureBookedOnTheCoachsPage',
    prepare: async (db, shared) => {
      const session = await one<{ id: string }>(db, `
        SELECT s.id FROM sessions s JOIN bookings b ON b.session_id = s.id JOIN players p ON p.id = b.player_id JOIN users m ON m.id = p.user_id
        JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
        WHERE m.email = 'maya@demo.vamoverse.app' AND u.email = 'alex@demo.vamoverse.app' AND b.status = 'confirmed'
          AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 hour' AND s.starts_at < now() + interval '20 days'
          AND (SELECT count(*) FROM bookings x WHERE x.session_id = s.id AND x.status IN ('held', 'confirmed')) >= s.capacity
        ORDER BY s.starts_at LIMIT 1`)
      shared.bookedSession = session.id
      return { VAMO_BOOKED_SESSION: session.id }
    },
    check: async (_db, shared) => `session ${shared.bookedSession} shows You’re booked instead of Full`,
  },
  {
    name: 'A player taps Edit profile on Me, sees the editor, and Back returns to the same Me',
    test: 'Journeys/test81_EditProfileOpensAndBackReturns',
    check: async () => 'me.editProfile is hittable and at least 44 pt tall; Edit profile opens; Back restores Me; no field touched',
  },
  {
    name: 'A player taps the screen coordinate at the live Edit profile centre, sees the editor, and Back returns to the same Me',
    test: 'Journeys/test81a_EditProfileOpensFromACoordinateTapAtItsLiveCenter',
    check: async () => 'a coordinate tap computed from the live me.editProfile frame opens Edit profile; Back restores Me; no field touched',
  },
  {
    name: 'A coach sees the event details page with roster statuses and the offering form behind Edit',
    test: 'Journeys/test85_CoachSeesEventDetailsPage',
    prepare: async (db, shared) => {
      const session = await one<{ id: string; title: string }>(db, `
        SELECT s.id, o.title FROM sessions s JOIN offerings o ON o.id = s.offering_id
        JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
        WHERE lower(u.email) = 'alex@demo.vamoverse.app' AND s.status = 'scheduled' AND s.starts_at > now()
        AND (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status NOT IN ('expired', 'cancelled')) >= 1
        ORDER BY s.starts_at LIMIT 1`)
      shared.event = { session: session.id, title: session.title, search: '' }
      return { VAMO_EVENT_SESSION: session.id, VAMO_EVENT_TITLE: session.title }
    },
    check: async () => 'event details title, subtitle, Edit, spots, search, Message group and Cancel; a player status; Edit opens the offering form',
  },
  {
    name: 'A coach sees per-status player sheets on the event page',
    test: 'Journeys/test86_EventPlayerMenuPerStatus',
    prepare: async (_db, shared) => {
      if (!shared.event) throw new Error('Event session fixture stopped: run the event details page flow first.')
      return { VAMO_EVENT_SESSION: shared.event.session, VAMO_EVENT_TITLE: shared.event.title }
    },
    check: async () => 'paid rows offer Remove only; unpaid add reminder and mark paid; invited add cancel invite',
  },
  {
    name: 'A coach searches invite suggestions and the phone row on the event page',
    test: 'Journeys/test89_EventInviteSearchRenders',
    prepare: async (db, shared) => {
      if (!shared.event) throw new Error('Event session fixture stopped: run the event details page flow first.')
      const hit = await one<{ name: string }>(db, `
        SELECT p.display_name AS name FROM clients c JOIN players p ON p.id = c.player_id
        JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
        WHERE lower(u.email) = 'alex@demo.vamoverse.app' AND c.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = $1 AND b.player_id = p.id
          AND b.status IN ('held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered'))
        LIMIT 1`, [shared.event.session])
      shared.event.search = hit.name
      return { VAMO_EVENT_SESSION: shared.event.session, VAMO_EVENT_TITLE: shared.event.title, VAMO_EVENT_SEARCH: hit.name }
    },
    check: async () => 'Invite suggestion with avatar and parent line; no-match message; phone row at 7 digits',
  },
  {
    name: 'A coach taps a player name through to the student page',
    test: 'Journeys/test90_EventWaitlistRowAndNameTap',
    prepare: async (_db, shared) => {
      if (!shared.event) throw new Error('Event session fixture stopped: run the event details page flow first.')
      return { VAMO_EVENT_SESSION: shared.event.session, VAMO_EVENT_TITLE: shared.event.title }
    },
    check: async () => 'name tap opens the student page',
  },
  {
    name: 'A coach sees a waitlisted row with Remove on the event page',
    test: 'Journeys/test90b_EventWaitlistRenders',
    prepare: async (db, shared) => {
      if (!shared.event) throw new Error('Event session fixture stopped: run the event details page flow first.')
      const { rows: [alex] } = await db.query<{ id: string; user: string }>(`
        SELECT pr.id, pr.user_id AS "user" FROM providers pr JOIN users u ON u.id = pr.user_id
        WHERE lower(u.email) = 'alex@demo.vamoverse.app'`)
      if (!alex) throw new Error('Event waitlist fixture stopped: alex@demo.vamoverse.app is missing.')
      const { rows: [cand] } = await db.query<{ session: string; offering: string; player: string; name: string }>(`
        SELECT s.id AS "session", s.offering_id AS "offering", p.id AS "player", p.display_name AS "name" FROM sessions s, players p
        WHERE s.id = $1 AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.player_id = p.id
          AND b.status IN ('held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered')) LIMIT 1`, [shared.event.session])
      if (!cand) throw new Error('Event waitlist fixture stopped: no player free for the session.')
      const id = `bk_e2e_${Date.now().toString(36)}`
      await db.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, payment_rule, price_cents, waitlisted_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'waitlisted', 'free', 0, now())`,
        [id, cand.session, cand.offering, alex.id, cand.player, cand.name, alex.user])
      shared.event.waitlist = id
      return { VAMO_EVENT_SESSION: shared.event.session, VAMO_EVENT_TITLE: shared.event.title, VAMO_EVENT_WAITLIST: id }
    },
    check: async (db, shared) => {
      if (shared.event?.waitlist) await db.query(`DELETE FROM bookings WHERE id = $1`, [shared.event.waitlist])
      return 'waitlist row with status and a Remove sheet; seed row cleaned up'
    },
  },
  {
    name: 'A player opens Connect AI agents from Settings and reaches the Allow screen and back',
    test: 'Journeys/test91_ConnectorSettingsToAllow',
    check: async () => 'settings.connectAgents opens the page; provider steps with Copy and Next; Allow screen with Allow and Cancel; Cancel returns to steps',
  },
  {
    name: 'A player sees every agent once on the empty Connect page',
    test: 'Journeys/test92_ConnectorEmptyStateListsAllAgentsOnce',
    check: async () => 'empty text with Claude, ChatGPT and Other assistant each Connectable; no agent under both sections',
  },
  {
    name: 'A player opens Edit profile and Share from Me and returns',
    test: 'Journeys/test93_MeOpensEditProfileAndShare',
    check: async () => 'me.header names Maya with @mayachen; Edit profile shows name and username rows; Share shows the card with four actions; Back returns to Me twice',
  },
  {
    name: 'A player opens the follow lists from Me and switches tabs',
    test: 'Journeys/test98_MeOpensFollowLists',
    check: async () => 'me.followers opens follow.screen with three tabs; switching to Following stays on the list',
  },
]
