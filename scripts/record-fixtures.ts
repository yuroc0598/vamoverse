import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { startStack } from './e2e-ios/stack'

const ROOT = resolve(__dirname, '..')

const PEOPLE = { coach: 'alex@demo.vamoverse.app', hitter: 'sam@demo.vamoverse.app', player: 'maya@demo.vamoverse.app', parent: 'dave@demo.vamoverse.app' }
const BLANK_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAXklEQVR4nO3PMQ0AMAzAsPInvYLYYVWKESTzjhsd8KsBrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BbQHKU9LC7/CP1AAAAABJRU5ErkJggg=='
type Who = keyof typeof PEOPLE | 'guest' | 'newbie' | 'lee'

interface Response { status: number; body: { data?: unknown; error?: { code: string; message: string } } }

function firstId(data: unknown, key: string, field?: string): string | undefined {
  const list = field ? (data as Record<string, unknown> | undefined)?.[field] : data
  return Array.isArray(list) ? (list.find((item) => item && typeof item === 'object' && key in item)?.[key] as string | undefined) : undefined
}

export async function recordFixtures(baseUrl: string, out: string, log: (line: string) => void = console.log): Promise<number> {
  const BASE_URL = baseUrl.replace(/\/$/, '')
  const OUT = out
  let written = 0

  async function signIn(email: string, verify = true): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, verify }) })
    const text = await res.text()
    let body: { data?: { token?: string }; error?: { message: string } } = {}
    try { body = JSON.parse(text) } catch { body = {} }
    if (!body.data?.token) throw new Error(`Dev sign-in failed for ${email}: ${body.error?.message ?? res.status}. Is the server in dev auth mode?`)
    return body.data.token
  }

  async function record(who: Who, token: string | null, name: string, input: Record<string, unknown> = {}, suffix = ''): Promise<Response> {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    const res = await fetch(`${BASE_URL}/api/commands/${name}`, { method: 'POST', headers, body: JSON.stringify(input) })
    const body = JSON.parse(await res.text()) as Response['body']
    writeFileSync(join(OUT, `${name}.${who}${suffix}.json`), `${JSON.stringify(body.error ? body : body.data, null, 2)}\n`)
    written++
    if (body.error && !suffix.startsWith('.error')) log(`  ! ${name} as ${who}: ${res.status} ${body.error.message}`)
    return { status: res.status, body }
  }

  if (!(await fetch(`${BASE_URL}/login`).then((r) => r.ok, () => false))) throw new Error(`No server at ${BASE_URL}. Start one with npm run dev (after db:dev and db:seed).`)
  mkdirSync(OUT, { recursive: true })
  for (const file of readdirSync(OUT)) if (file.endsWith('.json')) rmSync(join(OUT, file))

  const tokens = {} as Record<keyof typeof PEOPLE, string>
  for (const [who, email] of Object.entries(PEOPLE) as [keyof typeof PEOPLE, string][]) tokens[who] = await signIn(email)
  const everyone: [Who, string | null][] = [['guest', null], ...Object.entries(tokens) as [Who, string][]]

  for (const [who, token] of everyone) await record(who, token, 'account.me')
  await record('guest', null, 'account.get', {}, '.error-unauthorized')
  await record('player', tokens.player, 'sessions.list', {}, '.error-forbidden')
  await record('player', tokens.player, 'bookings.get', { bookingId: 'bkg_missing' }, '.error-not-found')
  await record('player', tokens.player, 'messages.start', {}, '.error-bad-request')

  const newbie = await signIn('newbie@demo.vamoverse.app', false)
  await record('newbie', newbie, 'account.me')
  await record('newbie', newbie, 'account.get')
  await record('newbie', newbie, 'family.list', {}, '.error-setup-required')
  await record('guest', 'expired-or-invalid-token', 'account.me', {}, '.error-session-expired')
  await record('newbie', newbie, 'onboarding.complete', { displayName: 'Nico Newbie', adult: false, playsTennis: true, level: { ntrp: '3.5' } }, '.error-not-adult')
  await record('newbie', newbie, 'onboarding.complete', { displayName: 'Nico Newbie', adult: true, playsTennis: false }, '.error-nothing-picked')
  await record('newbie', newbie, 'onboarding.complete', {
    displayName: 'Nico Newbie', adult: true, playsTennis: false, booksForKids: true,
    kids: [{ displayName: 'Ana Newbie', birthDate: `${new Date().getUTCFullYear() - 9}-04-01`, level: { tier: 'orange_ball' }, guardianConsent: false }],
  }, '.error-guardian-consent')
  await record('guest', null, 'auth.start', { phone: '(415) 555-0199' }, '.new-number')
  await record('guest', null, 'auth.verifyCode', { phone: '+14155550199', code: '123456' }, '.error-code-wrong')
  await record('guest', null, 'auth.start', { phone: '(415) 555-0103' }, '.has-password')
  await record('guest', null, 'auth.signIn', { phone: '+14155550103', password: 'not-the-password' }, '.error-wrong-password')
  await record('guest', null, 'auth.signIn', { phone: '+14155550103', password: 'vamoverse-dev' })
  await record('guest', null, 'auth.sendCode', { phone: '+14155550198', purpose: 'resetPassword' }, '.error-no-account')
  await record('guest', null, 'auth.sendCode', { phone: '+14155550103', purpose: 'resetPassword' })
  await record('newbie', newbie, 'account.setPassword', { password: 'short' }, '.error-weak-password')

  const lee = await signIn('lee@demo.vamoverse.app', false)
  await record('lee', lee, 'account.me')
  await record('lee', lee, 'family.list', {}, '.error-level-required')
  await record('newbie', newbie, 'todo.list', {}, '.error-setup-required')
  await record('newbie', newbie, 'me.get', {}, '.error-setup-required')
  for (const who of ['coach', 'hitter', 'player', 'parent'] as const) {
    await record(who, tokens[who], 'todo.list')
    await record(who, tokens[who], 'me.get')
  }
  await record('newbie', newbie, 'account.suggestUsername', { name: 'Nico Newbie' })
  await record('player', tokens.player, 'account.update', { username: 'alexrivera' }, '.error-username-taken')
  await record('player', tokens.player, 'account.update', { username: 'admin' }, '.error-username-reserved')
  const mayaFind = ((await record('player', tokens.player, 'account.get')).body.data as { findVisibility: string }).findVisibility
  await record('player', tokens.player, 'account.update', { findVisibility: mayaFind }, '.find-visibility')
  await record('guest', null, 'profile.tierOptions', {}, '.adult')
  await record('guest', null, 'profile.tierOptions', { junior: true }, '.junior')

  for (const who of ['coach', 'hitter', 'player', 'parent'] as const) {
    const token = tokens[who]
    for (const name of ['account.get', 'family.list', 'coaches.mine', 'credits.mine', 'payments.mine', 'notifications.list', 'assistant.history']) {
      await record(who, token, name)
    }
    const mine = await record(who, token, 'bookings.mine')
    const bookingId = firstId(mine.body.data, 'id') ?? firstId(mine.body.data, 'bookingId')
    if (bookingId) await record(who, token, 'bookings.get', { bookingId })
    const threads = await record(who, token, 'messages.threads')
    const threadId = firstId(threads.body.data, 'id') ?? firstId(threads.body.data, 'threadId')
    if (threadId) await record(who, token, 'messages.read', { threadId })
    await record(who, token, 'messages.search', { q: who === 'coach' ? 'dave' : 'alex' })
    await record(who, token, 'connections.requests')
  }

  for (const who of ['coach', 'hitter'] as const) {
    const token = tokens[who]
    const settings = (await record(who, token, 'provider.settings')).body.data as { slug?: string } | undefined
    if (who === 'hitter') {
      await record(who, token, 'payHow.update', { venmoHandle: '@sam-okafor-hits', zelleContact: null })
      await record(who, token, 'payHow.update', { venmoHandle: '@s' }, '.error-venmo-handle-invalid')
      await record(who, token, 'payHow.uploadQr', { kind: 'zelle', contentType: 'image/png', data: BLANK_PNG }, '.error-qr-not-found')
    }
    for (const name of ['clients.list', 'clients.invites', 'courts.list', 'credits.sold', 'packages.list', 'plan.get', 'money.summary', 'certifications.list']) {
      await record(who, token, name)
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7)
    const [y, m] = today.split('-').map(Number)
    const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
    await record(who, token, 'money.month', { month: today })
    await record(who, token, 'money.month', { month: previous }, '.previous')
    await record(who, token, 'money.monthCsv', { month: previous }, '.previous')
    const sessions = await record(who, token, 'sessions.list', { days: 14 })
    const sessionId = (sessions.body.data as { id: string; title: string }[] | undefined)?.find((s) => s.title === '3.5 Doubles Clinic')?.id ?? firstId(sessions.body.data, 'id')
    if (sessionId) {
      await record(who, token, 'sessions.get', { sessionId })
      await record(who, token, 'sessions.roster', { sessionId })
      if (who === 'coach') await record(who, token, 'sessions.update', { sessionId, priceCents: 959000 }, '.error-price-too-high')
    }
    const offerings = await record(who, token, 'offerings.list')
    const offeringId = firstId(offerings.body.data, 'id')
    if (offeringId) await record(who, token, 'offerings.get', { offeringId })
    const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(Date.now() + offset * 86_400_000))
    await record(who, token, 'coach.nav')
    await record(who, token, 'calendar.days', { from: day(0), to: day(1) })
    await record(who, token, 'calendar.days', { from: day(0), to: day(6) }, '.week')
    await record(who, token, 'calendar.weeks', { from: day(0), count: 8, weekStart: 0 })
    await record(who, token, 'calendar.days', { from: day(0), to: day(90) }, '.error-range-invalid')
    if (who === 'coach') {
      await record(who, token, 'offerings.tab', { kind: 'lessons', schedule: 'weekly' })
      await record(who, token, 'offerings.tab', { kind: 'lessons', schedule: 'once' }, '.once')
    } else await record(who, token, 'offerings.tab', { kind: 'hitting', schedule: 'weekly' })
    await record(who, token, 'offerings.all', { kind: who === 'coach' ? 'lessons' : 'hitting' })
    await record(who, token, 'clients.list', { booked: true, includeArchived: true }, '.booked')
    if (settings?.slug) {
      for (const name of ['schedule.public', 'packages.public']) await record('guest', null, name, { slug: settings.slug }, `.${who}`)
      if (who === 'coach') for (const viewer of ['player', 'parent'] as const) await record(viewer, tokens[viewer], 'schedule.public', { slug: settings.slug }, '.coach')
    }
  }

  const quiet = (token: string, name: string, input: Record<string, unknown>) => fetch(`${BASE_URL}/api/commands/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(input) })
    .then((r) => r.json() as Promise<{ data?: { events: { id: string; kind: string }[] } }>)
  const hostedCamp = (await quiet(tokens.coach, 'events.hosting', {})).data?.events.find((e) => e.kind === 'camp')?.id
  if (hostedCamp) {
    await quiet(tokens.coach, 'events.inviteHost', { eventId: hostedCamp, email: 'sam@demo.vamoverse.app' })
    await quiet(tokens.hitter, 'events.respondHost', { eventId: hostedCamp, accept: true })
  }
  for (const who of ['coach', 'hitter', 'player'] as const) await record(who, tokens[who], 'events.hosting')
  await record('coach', tokens.coach, 'events.hosting', { kind: 'match' }, '.tournaments')
  for (const who of ['coach', 'hitter'] as const) await record(who, tokens[who], 'events.newDefaults')
  const hosting = await fetch(`${BASE_URL}/api/commands/events.hosting`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.coach}` }, body: '{}' })
    .then((r) => r.json() as Promise<{ data?: { events: { id: string; kind: string }[] } }>)
  const campId = hosting.data?.events.find((e) => e.kind === 'camp')?.id
  const matchId = hosting.data?.events.find((e) => e.kind === 'match')?.id
  if (campId) {
    for (const who of ['coach', 'hitter'] as const) await record(who, tokens[who], 'events.get', { eventId: campId })
    await record('guest', null, 'events.view', { eventId: campId })
    for (const who of ['parent', 'hitter'] as const) await record(who, tokens[who], 'events.view', { eventId: campId })
    await record('coach', tokens.coach, 'events.schedule', { days: 40 })
    await record('hitter', tokens.hitter, 'events.publish', { eventId: campId }, '.error-creator-only')
    const signups = await record('coach', tokens.coach, 'events.registrations', { eventId: campId })
    await record('hitter', tokens.hitter, 'events.registrations', { eventId: campId })
    await record('coach', tokens.coach, 'events.registrationsCsv', { eventId: campId })
    const detailRes = await fetch(`${BASE_URL}/api/commands/events.get`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.coach}` }, body: JSON.stringify({ eventId: campId }) })
      .then((r) => r.json() as Promise<{ data?: { days: { id: string }[] } }>)
    const dayId = detailRes.data?.days[0]?.id
    if (dayId) await record('coach', tokens.coach, 'events.attendance', { eventId: campId, dayId })
    const registrationId = firstId(signups.body.data, 'registrationId')
    if (registrationId) {
      await record('hitter', tokens.hitter, 'events.moveTargets', { registrationId })
      await record('parent', tokens.parent, 'events.registration', { registrationId })
      await record('hitter', tokens.hitter, 'events.removeRegistration', { registrationId, refund: 'none' }, '.error-creator-only')
    }
    await record('parent', tokens.parent, 'events.mine')
    await record('parent', tokens.parent, 'payments.toPay')
    await record('player', tokens.player, 'calendar.feed')
  }
  await record('guest', null, 'find.events')

  if (matchId) {
    await record('coach', tokens.coach, 'events.get', { eventId: matchId }, '.match')
    await record('guest', null, 'events.view', { eventId: matchId }, '.match')
    await record('parent', tokens.parent, 'events.view', { eventId: matchId }, '.match')
    const detail = await fetch(`${BASE_URL}/api/commands/events.get`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.coach}` }, body: JSON.stringify({ eventId: matchId }) })
      .then((r) => r.json() as Promise<{ data?: { options: { id: string; division: { format: string } | null }[] } }>)
    const singles = detail.data?.options.find((o) => o.division?.format === 'singles')?.id
    const doubles = detail.data?.options.find((o) => o.division?.format === 'doubles')?.id
    if (singles) {
      await record('guest', null, 'draws.view', { eventId: matchId, optionId: singles })
      await record('coach', tokens.coach, 'draws.view', { eventId: matchId, optionId: singles })
      await record('parent', tokens.parent, 'draws.view', { eventId: matchId, optionId: singles })
      await record('coach', tokens.coach, 'draws.generate', { optionId: singles, format: 'round_robin', seeding: 'random' }, '.error-draw-published')
    }
    if (doubles) {
      const rows = await record('coach', tokens.coach, 'events.registrations', { eventId: matchId, optionId: doubles }, '.doubles')
      await record('coach', tokens.coach, 'draws.generate', { optionId: doubles, format: 'single_elimination', seeding: 'rating' }, '.error-unpaired-entries')
      const looking = (rows.body.data as { registrationId: string; lookingForPartner: boolean }[] | undefined)?.find((r) => r.lookingForPartner)
      if (looking) await record('hitter', tokens.hitter, 'events.registration', { registrationId: looking.registrationId }, '.doubles')
    }
  }

  const found = await record('guest', null, 'find.sessions')
  await record('guest', null, 'find.providers')
  const publicSession = firstId(found.body.data, 'id') ?? firstId(found.body.data, 'id', 'sessions')
  if (publicSession) {
    await record('guest', null, 'sessions.view', { sessionId: publicSession })
    await record('player', tokens.player, 'sessions.view', { sessionId: publicSession })
    await record('guest', null, 'bookings.create', { sessionId: publicSession }, '.error-sign-in-required')
    await record('hitter', tokens.hitter, 'bookings.create', { sessionId: publicSession }, '.error-method-required')
    await record('parent', tokens.parent, 'sessions.view', { sessionId: publicSession })
    const family = await fetch(`${BASE_URL}/api/commands/family.list`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.parent}` }, body: '{}' })
      .then((r) => r.json() as Promise<{ data?: { id: string; guardianUserId: string | null; needsRatingOrTier: boolean }[] }>)
    const noLevel = family.data?.find((p) => p.needsRatingOrTier && p.guardianUserId)
    if (noLevel) await record('parent', tokens.parent, 'bookings.create', { sessionId: publicSession, playerIds: [noLevel.id] }, '.error-rating-or-tier-missing')
    await record('guest', null, 'orders.quote', { sessionId: publicSession, method: 'card' })
  }
  await record('coach', tokens.coach, 'coach.setup')

  const mayaNotes = await fetch(`${BASE_URL}/api/commands/notifications.list`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.player}` }, body: '{}',
  }).then((r) => r.json() as Promise<{ data?: { items: { link: string | null }[] } }>)
  const link = mayaNotes.data?.items.map((n) => n.link).find((l): l is string => Boolean(l?.startsWith('/b/') && l.includes('?t=')))
  if (link) {
    const url = new URL(link, BASE_URL)
    await record('parent', tokens.parent, 'bookings.get', { bookingId: url.pathname.split('/')[2], token: url.searchParams.get('t') }, '.error-booking-other-account')
  }

  type Owed = { owed: { bookingId: string; playerName: string; payMethod: string | null; paymentStatus: string }[]; owedEvents: { registrationId: string; eventTitle: string; playerName: string }[] }
  const money = (await fetch(`${BASE_URL}/api/commands/money.summary`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.coach}` }, body: '{}' })
    .then((r) => r.json() as Promise<{ data?: Owed }>)).data
  const venmoOwed = money?.owed.find((o) => o.payMethod === 'venmo' && o.playerName === 'Leo Kim')?.bookingId
  const failedCard = money?.owed.find((o) => o.paymentStatus === 'failed')?.bookingId
  if (failedCard) await record('player', tokens.player, 'bookings.get', { bookingId: failedCard }, '.how-to-pay-card-first')
  if (venmoOwed) {
    const before = await record('parent', tokens.parent, 'bookings.get', { bookingId: venmoOwed }, '.how-to-pay')
    const sessionId = (before.body.data as { booking?: { sessionId: string } } | undefined)?.booking?.sessionId
    await record('parent', tokens.parent, 'bookings.markSent', { bookingId: venmoOwed, method: 'venmo' })
    if (sessionId) await record('coach', tokens.coach, 'sessions.roster', { sessionId }, '.sent-claim')
    await record('coach', tokens.coach, 'money.summary', {}, '.sent-claim')
  }
  const cashOnly = money?.owedEvents.find((o) => o.eventTitle === 'Fremont Open' && o.playerName === 'Leo Kim')?.registrationId
  if (cashOnly) await record('parent', tokens.parent, 'events.registration', { registrationId: cashOnly }, '.cash-only')
  const campOwed = money?.owedEvents.find((o) => o.eventTitle === 'Junior Camp' && o.playerName === 'Mia Kim')?.registrationId
  if (campOwed && campId) {
    await record('parent', tokens.parent, 'events.registration', { registrationId: campOwed }, '.how-to-pay')
    await record('parent', tokens.parent, 'events.markSent', { registrationId: campOwed, method: 'venmo' })
    await record('coach', tokens.coach, 'events.registrations', { eventId: campId }, '.sent-claim')
    await record('coach', tokens.coach, 'money.summary', {}, '.event-claim')
    const post = (token: string, name: string, input: Record<string, unknown>) =>
      fetch(`${BASE_URL}/api/commands/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(input) })
    await post(tokens.parent, 'events.markSent', { registrationId: campOwed, method: 'venmo' })
    const camp = await post(tokens.coach, 'events.get', { eventId: campId }).then((r) => r.json() as Promise<{ data?: { days?: { id: string; status: string }[] } }>)
    const day = camp.data?.days?.find((d) => d.status === 'scheduled')?.id
    if (!day) throw new Error('The camp has no day left to preview cancelling; check the seed.')
    await record('coach', tokens.coach, 'events.cancelDayPreview', { eventId: campId, dayId: day })
    await record('coach', tokens.coach, 'events.cancelPreview', { eventId: campId })
    const targets = await record('coach', tokens.coach, 'events.moveTargets', { registrationId: campOwed }, '.refund')
    const target = (targets.body.data as { targets?: { optionId: string; allowed: boolean }[] } | undefined)?.targets?.find((t) => t.allowed)
    if (!target) throw new Error('Mia’s camp sign-up has no option to switch to; check the seed.')
    const moved = await record('coach', tokens.coach, 'events.moveRegistration', { registrationId: campOwed, toOptionId: target.optionId, refund: 'policy' })
    const newId = (moved.body.data as { registration?: { registrationId: string } } | undefined)?.registration?.registrationId
    if (!newId) throw new Error('The switch didn’t return the new sign-up.')
    await record('parent', tokens.parent, 'events.registration', { registrationId: newId }, '.moved')
    await record('parent', tokens.parent, 'events.registration', { registrationId: campOwed }, '.moved-from')
    const checks = await record('coach', tokens.coach, 'money.summary', {}, '.claim-check')
    const check = (checks.body.data as { claimChecks?: { rows: { id: string; registrationId: string | null }[] } | null } | undefined)?.claimChecks?.rows.find((r) => r.registrationId === campOwed)
    if (!check) throw new Error('Mia’s Venmo claim didn’t open a “Did you get it?” check; check the seed.')
    await record('coach', tokens.coach, 'money.claimAnswer', { checkId: check.id, got: true })
    await record('coach', tokens.coach, 'money.summary', {}, '.to-refund')
    await record('coach', tokens.coach, 'events.refundSent', { registrationId: campOwed })
    await record('parent', tokens.parent, 'events.registration', { registrationId: campOwed }, '.refund-sent')
  }

  const call = async <T>(token: string, name: string, input: Record<string, unknown>): Promise<T> => {
    const res = await fetch(`${BASE_URL}/api/commands/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(input) })
    const body = await res.json() as { data?: T; error?: { message: string } }
    if (!res.ok || !body.data) throw new Error(`${name}: ${body.error?.message ?? res.status}`)
    return body.data
  }
  const dayOut = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const soon = await call<{ event: { id: string } }>(tokens.coach, 'events.create', {
    title: 'Holiday clinic', audience: 'all', methods: ['cash'], capacity: 8,
    schedule: { startDate: dayOut(3), endDate: dayOut(4), startTime: '09:00', endTime: '11:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Both days', priceCents: 10000 }, { label: 'Day one', priceCents: 6000, dates: [dayOut(3)] }],
  })
  await call(tokens.coach, 'events.publish', { eventId: soon.event.id })
  const soonView = await call<{ options: { id: string }[]; days: { id: string }[] }>(tokens.coach, 'events.get', { eventId: soon.event.id })
  await record('coach', tokens.coach, 'events.setDayPlan', { eventId: soon.event.id, dayId: soonView.days[0].id, skills: ['volley', 'footwork'] })
  await record('coach', tokens.coach, 'events.get', { eventId: soon.event.id }, '.day-plan')
  const kids = await call<{ id: string; displayName: string }[]>(tokens.parent, 'family.list', {})
  const leo = kids.find((k) => k.displayName === 'Leo Kim')
  if (!leo) throw new Error('Leo Kim is missing from the seed.')
  const soonReg = await call<{ registration: { id: string } }>(tokens.parent, 'events.register', { eventId: soon.event.id, optionId: soonView.options[0].id, playerId: leo.id, photoConsent: true, method: 'cash' })
  await call(tokens.coach, 'events.markPaid', { registrationId: soonReg.registration.id })
  await record('coach', tokens.coach, 'events.moveTargets', { registrationId: soonReg.registration.id }, '.policy')
  await call(tokens.coach, 'events.cancel', { eventId: soon.event.id, reason: 'Courts closed' })
  await record('coach', tokens.coach, 'events.get', { eventId: soon.event.id }, '.cancelled')
  await record('coach', tokens.coach, 'events.registrations', { eventId: soon.event.id }, '.cancelled')
  const students = await call<{ playerId: string; playerName: string }[]>(tokens.coach, 'clients.list', {})
  const student = students.find((c) => c.playerName === 'Maya Chen')
  if (!student) throw new Error('Maya Chen is missing from the coach’s students.')
  await record('coach', tokens.coach, 'clients.get', { playerId: student.playerId })
  const clientRows = await call<{ playerId: string; playerName: string; contactUserId: string; junior: boolean }[]>(tokens.coach, 'clients.list', {})
  const adultClient = (name: string) => {
    const row = clientRows.find((c) => c.playerName === name && !c.junior)
    if (!row) throw new Error(`${name} is missing from the coach’s adult clients.`)
    return row
  }
  const mayaClient = adultClient('Maya Chen')
  await record('coach', tokens.coach, 'players.clientContext', { userId: mayaClient.contactUserId })
  await record('coach', tokens.coach, 'players.clientContext', { userId: adultClient('Sarah Patel').contactUserId }, '.no-prepaid')
  const adultClientIds = new Set(clientRows.filter((c) => !c.junior).map((c) => c.contactUserId))
  const guardianIds = new Set(clientRows.filter((c) => c.junior).map((c) => c.contactUserId))
  const outside = new Map<string, 'family' | 'stranger'>()
  for (const query of ['Dave', 'Ken', 'Olivia', 'Sam', 'Lee', 'Sarah', 'Maya']) {
    const found = await call<{ results: { userId: string }[] }>(tokens.coach, 'players.search', { query, adultOnly: true, limit: 20 })
    for (const r of found.results) if (!adultClientIds.has(r.userId)) outside.set(r.userId, guardianIds.has(r.userId) ? 'family' : 'stranger')
  }
  const outsideOf = (kind: 'family' | 'stranger') => [...outside].find(([, k]) => k === kind)?.[0]
  const family = outsideOf('family')
  if (!family) throw new Error('No visible parent of the coach’s client children in the seed.')
  await record('coach', tokens.coach, 'players.clientContext', { userId: family }, '.family')
  const stranger = outsideOf('stranger')
  if (stranger) await record('coach', tokens.coach, 'players.clientContext', { userId: stranger }, '.not-client')
  await record('coach', tokens.coach, 'players.clientContext', { userId: 'usr_not_visible' }, '.error-not-found')
  await record('player', tokens.player, 'players.clientContext', { userId: mayaClient.contactUserId }, '.error-forbidden')
  const focusOffering = (await call<{ id: string; kind: string }[]>(tokens.coach, 'offerings.list', {})).find((o) => o.kind !== 'hitting')
  if (!focusOffering) throw new Error('The coach has no lesson series in the seed.')
  await record('coach', tokens.coach, 'offerings.setFocus', { offeringId: focusOffering.id, skills: ['forehand', 'footwork'] })
  await record('coach', tokens.coach, 'offerings.get', { offeringId: focusOffering.id }, '.focus')
  const focusSession = (await call<{ upcoming: { id: string }[] }>(tokens.coach, 'offerings.get', { offeringId: focusOffering.id })).upcoming[0]?.id
  if (focusSession) {
    await record('coach', tokens.coach, 'sessions.setFocus', { sessionId: focusSession, skills: ['serve', 'return'] })
    await record('coach', tokens.coach, 'sessions.get', { sessionId: focusSession }, '.focus')
  }
  const hitting = (await call<{ id: string; kind: string }[]>(tokens.hitter, 'offerings.list', {})).find((o) => o.kind === 'hitting')
  if (hitting) await record('hitter', tokens.hitter, 'offerings.setFocus', { offeringId: hitting.id, skills: ['serve'] }, '.error-hitting')
  await record('coach', tokens.coach, 'progress.setLevel', { playerId: student.playerId, skill: 'serve', tier: 3 })
  await record('coach', tokens.coach, 'progress.setLevel', { playerId: student.playerId, skill: 'serve', tier: 0 }, '.error-tier')
  await record('coach', tokens.coach, 'people.get', { playerId: student.playerId })
  await record('player', tokens.player, 'progress.get', { playerId: student.playerId })
  const tagged = firstId(await call(tokens.player, 'bookings.mine', {}), 'id')
  if (tagged) {
    await record('player', tokens.player, 'bookings.tagSkills', { bookingId: tagged, skills: ['backhand', 'mental'] })
    await record('player', tokens.player, 'bookings.get', { bookingId: tagged }, '.tags')
  }
  const lessonDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(Date.now() + 5 * 86_400_000))
  await record('coach', tokens.coach, 'offerings.create', { holidays: 'keep', kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: lessonDay, startTime: '07:00', durationMinutes: 60, playerId: student.playerId }, '.student')
  await record('coach', tokens.coach, 'offerings.create', { holidays: 'keep', kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: lessonDay, startTime: '09:00', durationMinutes: 60, forPhone: '(415) 555-0177', forName: 'Pat Doe', allowOverlap: true }, '.phone')
  await record('coach', tokens.coach, 'invites.page', {}, '.phone')
  await record('coach', tokens.coach, 'invites.text', { people: [{ name: 'Pat Text', phone: '(415) 555-0188' }] })
  await record('coach', tokens.coach, 'invites.text', { people: [{ name: 'Pat Text', phone: '(415) 555-0188' }, { name: 'Bad Number', phone: '555' }] }, '.error-invalid-phone')

  const nextChristmas = [new Date().getUTCFullYear(), new Date().getUTCFullYear() + 1].map((y) => `${y}-12-25`).find((d) => Date.parse(`${d}T12:00:00Z`) > Date.now() + 2 * 86_400_000)!
  if (Date.parse(`${nextChristmas}T12:00:00Z`) - Date.now() < 80 * 86_400_000) {
    await record('coach', tokens.coach, 'offerings.create', {
      kind: 'group', title: 'Holiday clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: dayOut(1), startTime: '06:30', durationMinutes: 60,
      repeatWeekdays: [new Date(`${nextChristmas}T12:00:00Z`).getUTCDay()], endDate: nextChristmas, allowOverlap: true,
    }, '.error-holidays')
  }
  const leoKid = kids.find((k) => k.displayName === 'Leo Kim')!
  const inviteDay = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(Date.now() + n * 86_400_000))
  const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()
  const many = await call<{ booking: { id: string } | null }>(tokens.coach, 'offerings.create', { holidays: 'keep',
    kind: 'private', title: 'Saturday private', capacity: 1, priceCents: 9000, methods: ['venmo', 'zelle', 'card'], cardTiming: 'at_booking',
    startDate: inviteDay(6), startTime: '08:00', durationMinutes: 60, repeatWeekdays: [weekday(inviteDay(6))], endDate: inviteDay(27), playerId: leoKid.id, allowOverlap: true,
  })
  if (!many.booking) throw new Error('The invite series made no booking.')
  await record('parent', tokens.parent, 'bookings.get', { bookingId: many.booking.id }, '.invited-methods')
  const one = await call<{ booking: { id: string } | null }>(tokens.coach, 'offerings.create', { holidays: 'keep',
    kind: 'private', title: 'One-time lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: inviteDay(8), startTime: '08:00', durationMinutes: 60, playerId: leoKid.id, allowOverlap: true,
  })
  if (!one.booking) throw new Error('The one-time invite made no booking.')
  await record('parent', tokens.parent, 'bookings.get', { bookingId: one.booking.id }, '.invited-one-method')
  await call(tokens.parent, 'bookings.acceptInvite', { bookingId: many.booking.id, allInSeries: false, method: 'venmo' })
  await record('parent', tokens.parent, 'bookings.get', { bookingId: many.booking.id }, '.series-waiting')

  const leoStudent = (await call<{ playerId: string; playerName: string }[]>(tokens.coach, 'clients.list', {})).find((c) => c.playerName === 'Leo Kim')
  if (!leoStudent) throw new Error('Leo Kim is missing from the coach’s students.')
  const leoPage = await call<{ notPaid: { rows: { bookingId: string | null; registrationId: string | null }[] } | null }>(tokens.coach, 'clients.get', { playerId: leoStudent.playerId })
  const leoOwed = leoPage.notPaid?.rows.find((r) => r.bookingId)?.bookingId
  if (!leoOwed) throw new Error('Leo has no started lesson left to pay; check the seed.')
  const leoBooking = await call<{ booking: { sessionId: string } }>(tokens.coach, 'bookings.get', { bookingId: leoOwed })
  await call(tokens.coach, 'bookings.markPaid', { bookingId: leoOwed, method: 'cash' })
  await record('coach', tokens.coach, 'sessions.roster', { sessionId: leoBooking.booking.sessionId }, '.paid-outside')
  await record('coach', tokens.coach, 'clients.get', { playerId: leoStudent.playerId }, '.paid-outside')
  await record('coach', tokens.coach, 'money.month', { month: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7) }, '.paid-outside')
  await record('coach', tokens.coach, 'bookings.changePaid', { bookingId: leoOwed, method: 'venmo' })
  if (campId) {
    const campRows = await call<{ registrationId: string; actions: { markPaid: boolean } }[]>(tokens.coach, 'events.registrations', { eventId: campId })
    const owedCamp = campRows.find((r) => r.actions.markPaid)
    if (owedCamp) {
      await call(tokens.coach, 'events.markPaid', { registrationId: owedCamp.registrationId, method: 'venmo' })
      await record('coach', tokens.coach, 'events.registrations', { eventId: campId }, '.paid-outside')
    }
  }
  const drop = await call<{ offering: { id: string } }>(tokens.coach, 'offerings.create', { holidays: 'keep',
    kind: 'group', title: 'Drop-in clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: dayOut(9), startTime: '06:00', durationMinutes: 60, allowOverlap: true,
  })
  const dropView = await call<{ upcoming: { id: string }[] }>(tokens.coach, 'offerings.get', { offeringId: drop.offering.id })
  const dropBooking = await call<{ booking: { id: string } }>(tokens.player, 'bookings.create', { sessionId: dropView.upcoming[0].id, method: 'cash' })
  await call(tokens.coach, 'bookings.markPaid', { bookingId: dropBooking.booking.id, method: 'cash' })
  await call(tokens.coach, 'bookings.cancel', { bookingId: dropBooking.booking.id })
  await call(tokens.coach, 'bookings.refundSent', { bookingId: dropBooking.booking.id })
  await record('coach', tokens.coach, 'bookings.markNotPaid', { bookingId: dropBooking.booking.id }, '.error-money-sent-back')

  const twoKids = (await call<{ id: string; guardianUserId: string | null; needsRatingOrTier: boolean }[]>(tokens.parent, 'family.list', {}))
    .filter((p) => p.guardianUserId && !p.needsRatingOrTier).slice(0, 2).map((p) => p.id)
  const group = await call<{ offering: { id: string } }>(tokens.coach, 'offerings.create', { holidays: 'keep',
    kind: 'group', title: 'Junior Squad', audience: 'juniors', capacity: 6, priceCents: 4000, methods: ['card', 'venmo'], cardTiming: 'at_booking', startDate: dayOut(10), startTime: '16:00', durationMinutes: 60, allowOverlap: true,
  })
  const squad = (await call<{ upcoming: { id: string }[] }>(tokens.coach, 'offerings.get', { offeringId: group.offering.id })).upcoming[0].id
  await record('parent', tokens.parent, 'orders.quote', { sessionId: squad, playerIds: twoKids, method: 'card' }, '.two-kids')
  await record('parent', tokens.parent, 'orders.quote', { sessionId: squad, playerIds: twoKids, method: 'venmo' }, '.two-kids-venmo')
  const ordered = await record('parent', tokens.parent, 'bookings.create', { sessionId: squad, playerIds: twoKids, method: 'venmo', requestId: 'fixture-two-kids' }, '.two-kids')
  const order = (ordered.body.data as { order?: { id: string }; bookings?: { id: string }[] } | undefined)
  if (order?.order && order.bookings) {
    await record('parent', tokens.parent, 'bookings.get', { bookingId: order.bookings[0].id }, '.order')
    await record('parent', tokens.parent, 'orders.markSent', { orderId: order.order.id, method: 'venmo' })
    await record('coach', tokens.coach, 'money.summary', {}, '.order-claim')
    await record('coach', tokens.coach, 'coach.todo', {}, '.order-claim')
    await record('coach', tokens.coach, 'orders.markPaid', { orderId: order.order.id, method: 'venmo' })
  }
  await record('parent', tokens.parent, 'bookings.create', { sessionId: squad, playerIds: twoKids, method: 'card', requestId: 'fixture-two-kids' }, '.retry')

  log(`Recorded ${written} responses from ${BASE_URL} → ${relative(ROOT, OUT) || OUT}/`)
  return written
}

const SHARED_PORTS = ['3000', '5433']

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const out = resolve(ROOT, flag('--out') ?? 'ios-native/VamoKit/Tests/VamoKitTests/Fixtures')
  const existing = flag('--base-url') ?? process.env.FIXTURES_BASE_URL
  if (existing) {
    if (SHARED_PORTS.includes(new URL(existing).port || '80')) throw new Error(`Refusing to record against ${existing}: that's the shared copy. Leave FIXTURES_BASE_URL unset to use a throwaway backend.`)
    await recordFixtures(existing, out)
    return
  }
  const port = Number(process.env.FIXTURES_PORT || 3102)
  const dbPort = Number(process.env.FIXTURES_DB_PORT || 5436)
  if (SHARED_PORTS.includes(String(port)) || SHARED_PORTS.includes(String(dbPort))) throw new Error(`Refusing to use port ${port}/${dbPort}: that's the shared copy. Pick your own FIXTURES_PORT and FIXTURES_DB_PORT.`)
  const logDir = mkdtempSync(join(tmpdir(), 'vamo-fixtures-'))
  console.log(`Starting a throwaway backend (logs in ${logDir})…`)
  const stack = await startStack({ port, dbPort, logDir })
  try { await recordFixtures(stack.baseUrl, out) } finally { await stack.stop() }
}

if (require.main === module) {
  main().then(() => process.exit(0), (error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
