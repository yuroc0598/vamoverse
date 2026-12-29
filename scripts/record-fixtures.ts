import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { startStack } from './e2e-ios/stack'
import {
  answerPaymentCheck,
  changeBookingPaid,
  completeOnboarding,
  createBooking,
  createCalendarFeed,
  createOffering,
  exportEventRegistrations,
  exportMoneyMonth,
  getAccount,
  getBooking,
  getClient,
  getClientContext,
  getCoachDays,
  getCoachNav,
  getCoachPlayer,
  getCoachSchedule,
  getCoachSession,
  getCoachSettings,
  getCoachSetup,
  getCoachTodo,
  getCoachWeeks,
  getDraw,
  getEvent,
  getEventAttendance,
  getEventDefaults,
  getHostedEvent,
  getInvitePage,
  getMePage,
  getMoneyMonth,
  getMoneySummary,
  getOffering,
  getOfferingsOverview,
  getPlan,
  getProgress,
  getRegistration,
  getRoster,
  getSession,
  getSignedIn,
  getToPay,
  listAssistantMessages,
  listBookings,
  listCertifications,
  listClientInvites,
  listClients,
  listCoachPackages,
  listCoachSessions,
  listCoaches,
  listConnectionRequests,
  listCourts,
  listCredits,
  listEventDays,
  listEventRegistrations,
  listEvents,
  listHostedEvents,
  listLevels,
  listMessages,
  listMyCoaches,
  listNotifications,
  listOfferings,
  listPackages,
  listPayments,
  listPlayers,
  listRegistrationMoveTargets,
  listRegistrations,
  listSessions,
  listSoldCredits,
  listThreads,
  listTodo,
  listWeeklySeries,
  makeDraw,
  markBookingNotPaid,
  markBookingSent,
  markOrderPaid,
  markOrderSent,
  markRegistrationRefundSent,
  markRegistrationSent,
  moveRegistration,
  previewCancelEvent,
  previewCancelEventDay,
  publishEvent,
  quoteOrder,
  removeRegistration,
  searchThreads,
  sendSignInCode,
  setBookingSkills,
  setDayPlan,
  setOfferingSkills,
  setPassword,
  setProgressLevel,
  setSessionSkills,
  signIn as signInWithPassword,
  startSignIn,
  startThread,
  suggestUsername,
  textInvites,
  updateAccount,
  updateSession,
  updatePayMethods,
  setPayQr,
  verifySignInCode,
  acceptInvite,
  answerHostInvite,
  cancelBooking,
  cancelEvent,
  inviteHost,
  markBookingPaid,
  markBookingRefundSent,
  markRegistrationPaid,
  createEvent,
  registerForEvent,
  searchPeople,
} from '../src/api/sdk.gen'
import { apiCall, apiClient, fixtureBody, laDay, laMonth, type Operation, type Wish } from './e2e-ios/v1'

const ROOT = resolve(__dirname, '..')

const PEOPLE = { coach: 'alex@demo.vamoverse.app', hitter: 'sam@demo.vamoverse.app', player: 'maya@demo.vamoverse.app', parent: 'dave@demo.vamoverse.app' }
const BLANK_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAXklEQVR4nO3PMQ0AMAzAsPInvYLYYVWKESTzjhsd8KsBrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BrQGtAa0BbQHKU9LC7/CP1AAAAABJRU5ErkJggg=='
type Who = keyof typeof PEOPLE | 'guest' | 'newbie' | 'lee'

interface Response { status: number; body: { error?: { code: string; message: string } } & Record<string, unknown> }

function firstId(data: unknown, key: string, field?: string): string | undefined {
  const list = field ? (data as Record<string, unknown> | undefined)?.[field] : data
  return Array.isArray(list) ? (list.find((item) => item && typeof item === 'object' && key in item)?.[key] as string | undefined) : undefined
}

export async function recordFixtures(baseUrl: string, out: string, log: (line: string) => void = console.log): Promise<number> {
  const BASE_URL = baseUrl.replace(/\/$/, '')
  const OUT = out
  const api = apiClient(BASE_URL)
  let written = 0

  async function signIn(email: string, verify = true): Promise<string> {
    const res = await fetch(`${BASE_URL}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, verify }) })
    const text = await res.text()
    let body: { data?: { token?: string }; error?: { message: string } } = {}
    try { body = JSON.parse(text) } catch { body = {} }
    if (!body.data?.token) throw new Error(`Dev sign-in failed for ${email}: ${body.error?.message ?? res.status}. Is the server in dev auth mode?`)
    return body.data.token
  }

  async function record<F extends Operation>(who: Who, token: string | null, file: string, operation: F, wish: Wish<F> = {} as Wish<F>, suffix = '', key?: string): Promise<Response> {
    const { status, body } = await apiCall(api, token, operation, wish, {}, key)
    const raw = (body ?? {}) as Response['body']
    writeFileSync(join(OUT, `${file}.${who}${suffix}.json`), `${JSON.stringify(fixtureBody(operation, raw), null, 2)}\n`)
    written++
    if ((raw as { error?: { message: string } }).error && !suffix.startsWith('.error')) log(`  ! ${file} as ${who}: ${status} ${(raw as { error: { message: string } }).error.message}`)
    return { status, body: raw }
  }

  if (!(await fetch(`${BASE_URL}/login`).then((r) => r.ok, () => false))) throw new Error(`No server at ${BASE_URL}. Start one with npm run dev (after db:dev and db:seed).`)
  mkdirSync(OUT, { recursive: true })
  for (const file of readdirSync(OUT)) if (file.endsWith('.json')) rmSync(join(OUT, file))

  const tokens = {} as Record<keyof typeof PEOPLE, string>
  for (const [who, email] of Object.entries(PEOPLE) as [keyof typeof PEOPLE, string][]) tokens[who] = await signIn(email)
  const everyone: [Who, string | null][] = [['guest', null], ...Object.entries(tokens) as [Who, string][]]

  for (const [who, token] of everyone) await record(who, token, 'account.me', getSignedIn, {})
  await record('guest', null, 'account.get', getAccount, {}, '.error-unauthorized')
  await record('player', tokens.player, 'sessions.list', listCoachSessions, {}, '.error-forbidden')
  await record('player', tokens.player, 'bookings.get', getBooking, { path: { bookingId: 'bkg_missing' } }, '.error-not-found')
  await record('player', tokens.player, 'messages.start', startThread, { body: {} }, '.error-bad-request')

  const newbie = await signIn('newbie@demo.vamoverse.app', false)
  await record('newbie', newbie, 'account.me', getSignedIn, {})
  await record('newbie', newbie, 'account.get', getAccount, {})
  await record('newbie', newbie, 'family.list', listPlayers, {}, '.error-setup-required')
  await record('guest', 'expired-or-invalid-token', 'account.me', getAccount, {}, '.error-session-expired')
  await record('newbie', newbie, 'onboarding.complete', completeOnboarding, { body: { displayName: 'Nico Newbie', adult: false, playsTennis: true, level: { ntrp: '3.5' } } }, '.error-not-adult')
  await record('newbie', newbie, 'onboarding.complete', completeOnboarding, { body: { displayName: 'Nico Newbie', adult: true, playsTennis: false } }, '.error-nothing-picked')
  await record('newbie', newbie, 'onboarding.complete', completeOnboarding, { body: { displayName: 'Nico Newbie', adult: true, playsTennis: false, booksForKids: true, kids: [{ displayName: 'Ana Newbie', birthDate: `${new Date().getUTCFullYear() - 9}-04-01`, level: { tier: 'orange_ball' }, guardianConsent: false }] } }, '.error-guardian-consent')
  await record('guest', null, 'auth.start', startSignIn, { body: { phone: '(415) 555-0199' } }, '.new-number')
  await record('guest', null, 'auth.verifyCode', verifySignInCode, { body: { phone: '+14155550199', code: '123456' } }, '.error-code-wrong')
  await record('guest', null, 'auth.start', startSignIn, { body: { phone: '(415) 555-0103' } }, '.has-password')
  await record('guest', null, 'auth.signIn', signInWithPassword, { body: { phone: '+14155550103', password: 'not-the-password' } }, '.error-wrong-password')
  await record('guest', null, 'auth.signIn', signInWithPassword, { body: { phone: '+14155550103', password: 'vamoverse-dev' } })
  await record('guest', null, 'auth.sendCode', sendSignInCode, { body: { phone: '+14155550198', purpose: 'resetPassword' } }, '.error-no-account')
  await record('guest', null, 'auth.sendCode', sendSignInCode, { body: { phone: '+14155550103', purpose: 'resetPassword' } })
  await record('newbie', newbie, 'account.setPassword', setPassword, { body: { password: 'short' } }, '.error-weak-password')

  const lee = await signIn('lee@demo.vamoverse.app', false)
  await record('lee', lee, 'account.me', getSignedIn, {})
  await record('lee', lee, 'family.list', listPlayers, {}, '.error-level-required')
  await record('newbie', newbie, 'todo.list', listTodo, {}, '.error-setup-required')
  await record('newbie', newbie, 'me.get', getMePage, {}, '.error-setup-required')
  for (const who of ['coach', 'hitter', 'player', 'parent'] as const) {
    await record(who, tokens[who], 'todo.list', listTodo, {})
    await record(who, tokens[who], 'me.get', getMePage, {})
  }
  await record('newbie', newbie, 'account.suggestUsername', suggestUsername, { body: { name: 'Nico Newbie' } })
  await record('player', tokens.player, 'account.update', updateAccount, { body: { username: 'alexrivera.tennis' } }, '.error-username-taken')
  await record('player', tokens.player, 'account.update', updateAccount, { body: { username: 'admin' } }, '.error-username-reserved')
  const mayaFind = ((await record('player', tokens.player, 'account.get', getAccount, {})).body as { findVisibility: string }).findVisibility
  await record('player', tokens.player, 'account.update', updateAccount, { body: { findVisibility: mayaFind as 'everyone' | 'connections' | 'none' } }, '.find-visibility')
  await record('guest', null, 'profile.tierOptions', listLevels, {}, '.adult')
  await record('guest', null, 'profile.tierOptions', listLevels, { query: { junior: true } }, '.junior')

  for (const who of ['coach', 'hitter', 'player', 'parent'] as const) {
    const token = tokens[who]
    for (const [file, operation] of [['account.get', getAccount], ['family.list', listPlayers], ['coaches.mine', listMyCoaches], ['credits.mine', listCredits], ['payments.mine', listPayments], ['notifications.list', listNotifications], ['assistant.history', listAssistantMessages]] as const) {
      await record(who, token, file, operation, {})
    }
    const mine = await record(who, token, 'bookings.mine', listBookings, {})
    const myBookings = (mine.body as unknown as { items?: unknown } | undefined)?.items
    const bookingId = firstId(myBookings, 'id') ?? firstId(myBookings, 'bookingId')
    if (bookingId) await record(who, token, 'bookings.get', getBooking, { path: { bookingId } })
    const threads = await record(who, token, 'messages.threads', listThreads, {})
    const threadItems = (threads.body as unknown as { items?: unknown } | undefined)?.items
    const threadId = firstId(threadItems, 'id') ?? firstId(threadItems, 'threadId')
    if (threadId) await record(who, token, 'messages.read', listMessages, { path: { threadId } })
    await record(who, token, 'messages.search', searchThreads, { body: { q: who === 'coach' ? 'dave' : 'alex' } })
    await record(who, token, 'connections.requests', listConnectionRequests, {})
  }

  for (const who of ['coach', 'hitter'] as const) {
    const token = tokens[who]
    const settings = (await record(who, token, 'provider.settings', getCoachSettings, {})).body as { slug?: string } | undefined
    if (who === 'hitter') {
      await record(who, token, 'payHow.update', updatePayMethods, { body: { venmoHandle: '@sam-okafor-hits', zelleContact: null } })
      await record(who, token, 'payHow.update', updatePayMethods, { body: { venmoHandle: '@s' } }, '.error-venmo-handle-invalid')
      await record(who, token, 'payHow.uploadQr', setPayQr, { path: { kind: 'zelle' }, body: { contentType: 'image/png', data: BLANK_PNG } }, '.error-qr-not-found')
    }
    for (const [file, operation] of [['clients.list', listClients], ['clients.invites', listClientInvites], ['courts.list', listCourts], ['credits.sold', listSoldCredits], ['packages.list', listPackages], ['plan.get', getPlan], ['money.summary', getMoneySummary], ['certifications.list', listCertifications]] as const) {
      await record(who, token, file, operation, {})
    }
    const today = laMonth()
    const [y, m] = today.split('-').map(Number)
    const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
    await record(who, token, 'money.month', getMoneyMonth, { path: { month: today } })
    await record(who, token, 'money.month', getMoneyMonth, { path: { month: previous } }, '.previous')
    await record(who, token, 'money.monthCsv', exportMoneyMonth, { path: { month: previous } }, '.previous')
    const sessions = await record(who, token, 'sessions.list', listCoachSessions, { query: { days: 14 } })
    const sessionRows = (sessions.body as unknown as { items?: { id: string; title: string }[] } | undefined)?.items
    const sessionId = sessionRows?.find((s) => s.title === '3.5 Doubles Clinic')?.id ?? firstId(sessionRows, 'id')
    if (sessionId) {
      await record(who, token, 'sessions.get', getCoachSession, { path: { sessionId } })
      await record(who, token, 'sessions.roster', getRoster, { path: { sessionId } })
      if (who === 'coach') await record(who, token, 'sessions.update', updateSession, { path: { sessionId }, body: { priceCents: 959000 } }, '.error-price-too-high')
    }
    const offerings = await record(who, token, 'offerings.list', listWeeklySeries, {})
    const offeringId = firstId((offerings.body as unknown as { items?: unknown } | undefined)?.items, 'id')
    if (offeringId) await record(who, token, 'offerings.get', getOffering, { path: { offeringId } })
    const day = (offset: number) => laDay('America/Los_Angeles', offset)
    await record(who, token, 'coach.nav', getCoachNav, {})
    await record(who, token, 'calendar.days', getCoachDays, { query: { from: day(0), to: day(1) } })
    await record(who, token, 'calendar.days', getCoachDays, { query: { from: day(0), to: day(6) } }, '.week')
    await record(who, token, 'calendar.weeks', getCoachWeeks, { query: { from: day(0), count: 8, weekStart: 0 } })
    await record(who, token, 'calendar.days', getCoachDays, { query: { from: day(0), to: day(90) } }, '.error-range-invalid')
    if (who === 'coach') {
      await record(who, token, 'offerings.tab', getOfferingsOverview, { query: { kind: 'lessons', schedule: 'weekly' } })
      await record(who, token, 'offerings.tab', getOfferingsOverview, { query: { kind: 'lessons', schedule: 'once' } }, '.once')
    } else await record(who, token, 'offerings.tab', getOfferingsOverview, { query: { kind: 'hitting', schedule: 'weekly' } })
    await record(who, token, 'offerings.all', listOfferings, { query: { kind: who === 'coach' ? 'lessons' : 'hitting' } })
    await record(who, token, 'clients.list', listClients, { query: { booked: true, includeArchived: true } }, '.booked')
    if (settings?.slug) {
      for (const [file, operation] of [['schedule.public', getCoachSchedule], ['packages.public', listCoachPackages]] as const) await record('guest', null, file, operation, { path: { slug: settings.slug } }, `.${who}`)
      if (who === 'coach') for (const viewer of ['player', 'parent'] as const) await record(viewer, tokens[viewer], 'schedule.public', getCoachSchedule, { path: { slug: settings.slug } }, '.coach')
    }
  }

  const quietHost = (await apiCall(api, tokens.coach, listHostedEvents, {}))
    .body as { items: { id: string; kind: string; title: string }[] }
  const hostedCamp = quietHost.items.find((e) => e.kind === 'camp')?.id
  if (hostedCamp) {
    await apiCall(api, tokens.coach, inviteHost, { path: { eventId: hostedCamp }, body: { email: 'sam@demo.vamoverse.app' } })
    await apiCall(api, tokens.hitter, answerHostInvite, { path: { eventId: hostedCamp }, body: { accept: true } })
  }
  for (const who of ['coach', 'hitter', 'player'] as const) await record(who, tokens[who], 'events.hosting', listHostedEvents, {})
  await record('coach', tokens.coach, 'events.hosting', listHostedEvents, { query: { kind: 'match' } }, '.tournaments')
  for (const who of ['coach', 'hitter'] as const) await record(who, tokens[who], 'events.newDefaults', getEventDefaults, {})
  const hosting = (await apiCall(api, tokens.coach, listHostedEvents, {}))
    .body as { items: { id: string; kind: string; title: string }[] }
  const campId = hosting.items.find((e) => e.kind === 'camp' && e.title === 'Junior Camp')?.id ?? hosting.items.find((e) => e.kind === 'camp')?.id
  const matchId = hosting.items.find((e) => e.kind === 'match')?.id
  if (campId) {
    await record('coach', tokens.coach, 'events.get', getHostedEvent, { path: { eventId: campId } })
    await record('guest', null, 'events.view', getEvent, { path: { eventId: campId } })
    for (const who of ['parent', 'hitter'] as const) await record(who, tokens[who], 'events.view', getEvent, { path: { eventId: campId } })
    await record('coach', tokens.coach, 'events.schedule', listEventDays, { query: { days: 40 } })
    await record('hitter', tokens.hitter, 'events.publish', publishEvent, { path: { eventId: campId } }, '.error-creator-only')
    const signups = await record('coach', tokens.coach, 'events.registrations', listEventRegistrations, { path: { eventId: campId } })
    await record('coach', tokens.coach, 'events.registrationsCsv', exportEventRegistrations, { path: { eventId: campId } })
    const detailRes = (await apiCall(api, tokens.coach, getHostedEvent, { path: { eventId: campId } }))
      .body as { days: { id: string }[] }
    const dayId = detailRes.days[0]?.id
    if (dayId) await record('coach', tokens.coach, 'events.attendance', getEventAttendance, { path: { eventId: campId, dayId } })
    const registrationId = firstId((signups.body as unknown as { items?: unknown } | undefined)?.items, 'registrationId')
    if (registrationId) {
      await record('parent', tokens.parent, 'events.registration', getRegistration, { path: { registrationId } })
      await record('hitter', tokens.hitter, 'events.removeRegistration', removeRegistration, { path: { registrationId }, body: { refund: 'none' } }, '.error-creator-only')
    }
    await record('parent', tokens.parent, 'events.mine', listRegistrations, {})
    await record('parent', tokens.parent, 'payments.toPay', getToPay, {})
    await record('player', tokens.player, 'calendar.feed', createCalendarFeed, {})
  }
  await record('guest', null, 'find.events', listEvents, {})

  if (matchId) {
    await record('coach', tokens.coach, 'events.get', getHostedEvent, { path: { eventId: matchId } }, '.match')
    await record('guest', null, 'events.view', getEvent, { path: { eventId: matchId } }, '.match')
    await record('parent', tokens.parent, 'events.view', getEvent, { path: { eventId: matchId } }, '.match')
    const detail = (await apiCall(api, tokens.coach, getHostedEvent, { path: { eventId: matchId } }))
      .body as { options: { id: string; division: { format: string } | null }[] }
    const singles = detail.options.find((o) => o.division?.format === 'singles')?.id
    const doubles = detail.options.find((o) => o.division?.format === 'doubles')?.id
    if (singles) {
      await record('guest', null, 'draws.view', getDraw, { path: { eventId: matchId, optionId: singles } })
      await record('coach', tokens.coach, 'draws.view', getDraw, { path: { eventId: matchId, optionId: singles } })
      await record('parent', tokens.parent, 'draws.view', getDraw, { path: { eventId: matchId, optionId: singles } })
      await record('coach', tokens.coach, 'draws.generate', makeDraw, { path: { optionId: singles }, body: { format: 'round_robin', seeding: 'random' } }, '.error-draw-published')
    }
    if (doubles) {
      const rows = await record('coach', tokens.coach, 'events.registrations', listEventRegistrations, { path: { eventId: matchId }, query: { optionId: doubles } }, '.doubles')
      await record('coach', tokens.coach, 'draws.generate', makeDraw, { path: { optionId: doubles }, body: { format: 'single_elimination', seeding: 'rating' } }, '.error-unpaired-entries')
      const looking = ((rows.body as unknown as { items?: { registrationId: string; lookingForPartner: boolean }[] } | undefined)?.items)?.find((r) => r.lookingForPartner)
      if (looking) await record('hitter', tokens.hitter, 'events.registration', getRegistration, { path: { registrationId: looking.registrationId } }, '.doubles')
    }
  }

  const found = await record('guest', null, 'find.sessions', listSessions, {})
  await record('guest', null, 'find.providers', listCoaches, {})
  const publicSession = firstId((found.body as unknown as { items?: unknown } | undefined)?.items, 'id')
  if (publicSession) {
    await record('guest', null, 'sessions.view', getSession, { path: { sessionId: publicSession } })
    await record('player', tokens.player, 'sessions.view', getSession, { path: { sessionId: publicSession } })
    await record('guest', null, 'bookings.create', createBooking, { body: { sessionId: publicSession } }, '.error-sign-in-required')
    await record('hitter', tokens.hitter, 'bookings.create', createBooking, { body: { sessionId: publicSession } }, '.error-method-required')
    await record('parent', tokens.parent, 'sessions.view', getSession, { path: { sessionId: publicSession } })
    const family = ((await apiCall(api, tokens.parent, listPlayers, {}))
      .body as { items: { id: string; guardianUserId: string | null; needsRatingOrTier: boolean }[] }).items
    const noLevel = family.find((p) => p.needsRatingOrTier && p.guardianUserId)
    if (noLevel) await record('parent', tokens.parent, 'bookings.create', createBooking, { body: { sessionId: publicSession, playerIds: [noLevel.id] } }, '.error-rating-or-tier-missing')
    await record('guest', null, 'orders.quote', quoteOrder, { body: { sessionId: publicSession, method: 'card' } })
  }
  await record('coach', tokens.coach, 'coach.setup', getCoachSetup, {})

  const mayaNotes = (await apiCall(api, tokens.player, listNotifications, {}))
    .body as { items: { link: string | null }[] }
  const link = mayaNotes.items.map((n) => n.link).find((l): l is string => Boolean(l?.startsWith('/b/') && l.includes('?t=')))
  if (link) {
    const url = new URL(link, BASE_URL)
    await record('parent', tokens.parent, 'bookings.get', getBooking, { path: { bookingId: url.pathname.split('/')[2] }, headers: { 'X-Link-Token': url.searchParams.get('t') } }, '.error-booking-other-account')
  }

  type Owed = { owed: { bookingId: string; playerName: string; payMethod: string | null; paymentStatus: string }[]; owedEvents: { registrationId: string; eventTitle: string; playerName: string }[] }
  const money = (await apiCall(api, tokens.coach, getMoneySummary, {}))
    .body as Owed
  const venmoOwed = money?.owed.find((o) => o.payMethod === 'venmo' && o.playerName === 'Leo Kim')?.bookingId
  const failedCard = money?.owed.find((o) => o.paymentStatus === 'failed')?.bookingId
  if (failedCard) await record('player', tokens.player, 'bookings.get', getBooking, { path: { bookingId: failedCard } }, '.how-to-pay-card-first')
  if (venmoOwed) {
    const before = await record('parent', tokens.parent, 'bookings.get', getBooking, { path: { bookingId: venmoOwed } }, '.how-to-pay')
    const sessionId = (before.body as { booking?: { sessionId: string } } | undefined)?.booking?.sessionId
    await record('parent', tokens.parent, 'bookings.markSent', markBookingSent, { path: { bookingId: venmoOwed }, body: { method: 'venmo' } })
    if (sessionId) await record('coach', tokens.coach, 'sessions.roster', getRoster, { path: { sessionId } }, '.sent-claim')
    await record('coach', tokens.coach, 'money.summary', getMoneySummary, {}, '.sent-claim')
  }
  const cashOnly = money?.owedEvents.find((o) => o.eventTitle === 'Fremont Open' && o.playerName === 'Leo Kim')?.registrationId
  if (cashOnly) await record('parent', tokens.parent, 'events.registration', getRegistration, { path: { registrationId: cashOnly } }, '.cash-only')
  const campOwed = money?.owedEvents.find((o) => o.eventTitle === 'Junior Camp' && o.playerName === 'Mia Kim')?.registrationId
  if (campOwed && campId) {
    await record('parent', tokens.parent, 'events.registration', getRegistration, { path: { registrationId: campOwed } }, '.how-to-pay')
    await record('parent', tokens.parent, 'events.markSent', markRegistrationSent, { path: { registrationId: campOwed }, body: { method: 'venmo' } })
    await record('coach', tokens.coach, 'events.registrations', listEventRegistrations, { path: { eventId: campId } }, '.sent-claim')
    await record('coach', tokens.coach, 'money.summary', getMoneySummary, {}, '.event-claim')
    await apiCall(api, tokens.parent, markRegistrationSent, { path: { registrationId: campOwed }, body: { method: 'venmo' } })
    const camp = (await apiCall(api, tokens.coach, getHostedEvent, { path: { eventId: campId } })).body as { days?: { id: string; status: string }[] }
    const day = (camp as { days?: { id: string; status: string }[] }).days?.find((d) => d.status === 'scheduled')?.id
    if (!day) throw new Error('The camp has no day left to preview cancelling; check the seed.')
    await record('coach', tokens.coach, 'events.cancelDayPreview', previewCancelEventDay, { path: { eventId: campId, dayId: day } })
    await record('coach', tokens.coach, 'events.cancelPreview', previewCancelEvent, { path: { eventId: campId } })
    const targets = await record('coach', tokens.coach, 'events.moveTargets', listRegistrationMoveTargets, { path: { registrationId: campOwed } }, '.refund')
    const target = (targets.body as { targets?: { optionId: string; allowed: boolean }[] } | undefined)?.targets?.find((t) => t.allowed)
    if (!target) throw new Error('Mia’s camp sign-up has no option to switch to; check the seed.')
    const moved = await record('coach', tokens.coach, 'events.moveRegistration', moveRegistration, { path: { registrationId: campOwed }, body: { toOptionId: target.optionId, refund: 'policy' } })
    const newId = (moved.body as { registration?: { registrationId: string } } | undefined)?.registration?.registrationId
    if (!newId) throw new Error('The switch didn’t return the new sign-up.')
    await record('parent', tokens.parent, 'events.registration', getRegistration, { path: { registrationId: newId } }, '.moved')
    await record('parent', tokens.parent, 'events.registration', getRegistration, { path: { registrationId: campOwed } }, '.moved-from')
    const checks = await record('coach', tokens.coach, 'money.summary', getMoneySummary, {}, '.claim-check')
    const check = (checks.body as { claimChecks?: { rows: { id: string; registrationId: string | null }[] } | null } | undefined)?.claimChecks?.rows.find((r) => r.registrationId === campOwed)
    if (!check) throw new Error('Mia’s Venmo claim didn’t open a “Did you get it?” check; check the seed.')
    await record('coach', tokens.coach, 'money.claimAnswer', answerPaymentCheck, { path: { checkId: check.id }, body: { got: true } })
    await record('coach', tokens.coach, 'money.summary', getMoneySummary, {}, '.to-refund')
    await record('coach', tokens.coach, 'events.refundSent', markRegistrationRefundSent, { path: { registrationId: campOwed }, body: {} })
    await record('parent', tokens.parent, 'events.registration', getRegistration, { path: { registrationId: campOwed } }, '.refund-sent')
  }

  const call = async <F extends Operation>(token: string | null, operation: F, wish: Wish<F>): Promise<unknown> => {
    const { status, body } = await apiCall(api, token, operation, wish)
    if (status < 200 || status >= 300 || body == null) throw new Error(`${operation.name}: ${(body as { error?: { message: string } })?.error?.message ?? status}`)
    return body
  }
  const dayOut = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const soon = (await call(tokens.coach, createEvent, { body: { title: 'Holiday clinic', audience: 'all', methods: ['cash'], capacity: 8, schedule: { startDate: dayOut(3), endDate: dayOut(4), startTime: '09:00', endTime: '11:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 10000 }, { label: 'Day one', priceCents: 6000, dates: [dayOut(3)] }] } }) as { event: { id: string } })
  await call(tokens.coach, publishEvent, { path: { eventId: soon.event.id } })
  const soonView = (await call(tokens.coach, getHostedEvent, { path: { eventId: soon.event.id } }) as { options: { id: string }[]; days: { id: string }[] })
  await record('coach', tokens.coach, 'events.setDayPlan', setDayPlan, { path: { eventId: soon.event.id, dayId: soonView.days[0].id }, body: { skills: ['volley', 'footwork'] } })
  await record('coach', tokens.coach, 'events.get', getHostedEvent, { path: { eventId: soon.event.id } }, '.day-plan')
  const kids = ((await call(tokens.parent, listPlayers, {}) as { items: { id: string; displayName: string }[] })).items
  const leo = kids.find((k) => k.displayName === 'Leo Kim')
  if (!leo) throw new Error('Leo Kim is missing from the seed.')
  const soonReg = (await call(tokens.parent, registerForEvent, { path: { eventId: soon.event.id }, body: { optionId: soonView.options[0].id, playerId: leo.id, photoConsent: true, method: 'cash' } }) as { registration: { id: string } })
  await call(tokens.coach, markRegistrationPaid, { path: { registrationId: soonReg.registration.id }, body: {} })
  await record('coach', tokens.coach, 'events.moveTargets', listRegistrationMoveTargets, { path: { registrationId: soonReg.registration.id } }, '.policy')
  await call(tokens.coach, cancelEvent, { path: { eventId: soon.event.id }, body: { reason: 'Courts closed' } })
  await record('coach', tokens.coach, 'events.get', getHostedEvent, { path: { eventId: soon.event.id } }, '.cancelled')
  await record('coach', tokens.coach, 'events.registrations', listEventRegistrations, { path: { eventId: soon.event.id } }, '.cancelled')
  const students = ((await call(tokens.coach, listClients, {}) as { items: { playerId: string; playerName: string }[] })).items
  const student = students.find((c) => c.playerName === 'Maya Chen')
  if (!student) throw new Error('Maya Chen is missing from the coach’s students.')
  await record('coach', tokens.coach, 'clients.get', getClient, { path: { playerId: student.playerId } })
  const clientRows = ((await call(tokens.coach, listClients, {}) as { items: { playerId: string; playerName: string; contactUserId: string; junior: boolean }[] })).items
  const adultClient = (name: string) => {
    const row = clientRows.find((c) => c.playerName === name && !c.junior)
    if (!row) throw new Error(`${name} is missing from the coach’s adult clients.`)
    return row
  }
  const mayaClient = adultClient('Maya Chen')
  await record('coach', tokens.coach, 'players.clientContext', getClientContext, { path: { userId: mayaClient.contactUserId } })
  await record('coach', tokens.coach, 'players.clientContext', getClientContext, { path: { userId: adultClient('Sarah Patel').contactUserId } }, '.no-prepaid')
  const adultClientIds = new Set(clientRows.filter((c) => !c.junior).map((c) => c.contactUserId))
  const guardianIds = new Set(clientRows.filter((c) => c.junior).map((c) => c.contactUserId))
  const outside = new Map<string, 'family' | 'stranger'>()
  for (const query of ['Dave', 'Ken', 'Olivia', 'Sam', 'Lee', 'Sarah', 'Maya']) {
    const found = (await call(tokens.coach, searchPeople, { query: { limit: 20 }, body: { query, adultOnly: true } }) as { results: { userId: string }[] })
    for (const r of found.results) if (!adultClientIds.has(r.userId)) outside.set(r.userId, guardianIds.has(r.userId) ? 'family' : 'stranger')
  }
  const outsideOf = (kind: 'family' | 'stranger') => [...outside].find(([, k]) => k === kind)?.[0]
  const family = outsideOf('family')
  if (!family) throw new Error('No visible parent of the coach’s client children in the seed.')
  await record('coach', tokens.coach, 'players.clientContext', getClientContext, { path: { userId: family } }, '.family')
  const stranger = outsideOf('stranger')
  if (stranger) await record('coach', tokens.coach, 'players.clientContext', getClientContext, { path: { userId: stranger } }, '.not-client')
  await record('coach', tokens.coach, 'players.clientContext', getClientContext, { path: { userId: 'usr_not_visible' } }, '.error-not-found')
  await record('player', tokens.player, 'players.clientContext', getClientContext, { path: { userId: mayaClient.contactUserId } }, '.error-forbidden')
  const focusOffering = ((await call(tokens.coach, listWeeklySeries, {}) as { items: { id: string; kind: string }[] }).items).find((o) => o.kind !== 'hitting')
  if (!focusOffering) throw new Error('The coach has no lesson series in the seed.')
  await record('coach', tokens.coach, 'offerings.setFocus', setOfferingSkills, { path: { offeringId: focusOffering.id }, body: { skills: ['forehand', 'footwork'] } })
  await record('coach', tokens.coach, 'offerings.get', getOffering, { path: { offeringId: focusOffering.id } }, '.focus')
  const focusSession = ((await call(tokens.coach, getOffering, { path: { offeringId: focusOffering.id } }) as { upcoming: { id: string }[] })).upcoming[0]?.id
  if (focusSession) {
    await record('coach', tokens.coach, 'sessions.setFocus', setSessionSkills, { path: { sessionId: focusSession }, body: { skills: ['serve', 'return'] } })
    await record('coach', tokens.coach, 'sessions.get', getCoachSession, { path: { sessionId: focusSession } }, '.focus')
  }
  const hitting = ((await call(tokens.hitter, listWeeklySeries, {}) as { items: { id: string; kind: string }[] }).items).find((o) => o.kind === 'hitting')
  if (hitting) await record('hitter', tokens.hitter, 'offerings.setFocus', setOfferingSkills, { path: { offeringId: hitting.id }, body: { skills: ['serve'] } }, '.error-hitting')
  await record('coach', tokens.coach, 'progress.setLevel', setProgressLevel, { path: { playerId: student.playerId, skill: 'serve' }, body: { tier: 3 } })
  await record('coach', tokens.coach, 'progress.setLevel', setProgressLevel, { path: { playerId: student.playerId, skill: 'serve' }, body: { tier: 0 } }, '.error-tier')
  await record('coach', tokens.coach, 'people.get', getCoachPlayer, { path: { playerId: student.playerId } })
  await record('player', tokens.player, 'progress.get', getProgress, { path: { playerId: student.playerId } })
  const tagged = firstId(((await call(tokens.player, listBookings, {}) as { items?: unknown } | undefined)?.items), 'id')
  if (tagged) {
    await record('player', tokens.player, 'bookings.tagSkills', setBookingSkills, { path: { bookingId: tagged }, body: { skills: ['backhand', 'mental'] } })
    await record('player', tokens.player, 'bookings.get', getBooking, { path: { bookingId: tagged } }, '.tags')
  }
  const lessonDay = laDay('America/Los_Angeles', 5)
  await record('coach', tokens.coach, 'offerings.create', createOffering, { body: { holidays: 'keep', kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: lessonDay, startTime: '07:00', durationMinutes: 60, forPlayerId: student.playerId } }, '.student')
  await record('coach', tokens.coach, 'offerings.create', createOffering, { body: { holidays: 'keep', kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: lessonDay, startTime: '09:00', durationMinutes: 60, forPhone: '(415) 555-0177', forName: 'Pat Doe', allowOverlap: true } }, '.phone')
  await record('coach', tokens.coach, 'invites.page', getInvitePage, {}, '.phone')
  await record('coach', tokens.coach, 'invites.text', textInvites, { body: { people: [{ name: 'Pat Text', phone: '(415) 555-0188' }] } })
  await record('coach', tokens.coach, 'invites.text', textInvites, { body: { people: [{ name: 'Pat Text', phone: '(415) 555-0188' }, { name: 'Bad Number', phone: '555' }] } }, '.error-invalid-phone')

  const nextChristmas = [new Date().getUTCFullYear(), new Date().getUTCFullYear() + 1].map((y) => `${y}-12-25`).find((d) => Date.parse(`${d}T12:00:00Z`) > Date.now() + 2 * 86_400_000)!
  if (Date.parse(`${nextChristmas}T12:00:00Z`) - Date.now() < 80 * 86_400_000) {
    await record('coach', tokens.coach, 'offerings.create', createOffering, { body: { kind: 'group', title: 'Holiday clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: dayOut(1), startTime: '06:30', durationMinutes: 60, repeatWeekdays: [new Date(`${nextChristmas}T12:00:00Z`).getUTCDay()], endDate: nextChristmas, allowOverlap: true } }, '.error-holidays')
  }
  const leoKid = kids.find((k) => k.displayName === 'Leo Kim')!
  const inviteDay = (n: number) => laDay('America/Los_Angeles', n)
  const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()
  const many = (await call(tokens.coach, createOffering, { body: { holidays: 'keep', kind: 'private', title: 'Saturday private', capacity: 1, priceCents: 9000, methods: ['venmo', 'zelle', 'card'], cardTiming: 'at_booking', startDate: inviteDay(6), startTime: '08:00', durationMinutes: 60, repeatWeekdays: [weekday(inviteDay(6))], endDate: inviteDay(27), forPlayerId: leoKid.id, allowOverlap: true } }) as { booking: { id: string } | null })
  if (!many.booking) throw new Error('The invite series made no booking.')
  await record('parent', tokens.parent, 'bookings.get', getBooking, { path: { bookingId: many.booking.id } }, '.invited-methods')
  const one = (await call(tokens.coach, createOffering, { body: { holidays: 'keep', kind: 'private', title: 'One-time lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: inviteDay(8), startTime: '08:00', durationMinutes: 60, forPlayerId: leoKid.id, allowOverlap: true } }) as { booking: { id: string } | null })
  if (!one.booking) throw new Error('The one-time invite made no booking.')
  await record('parent', tokens.parent, 'bookings.get', getBooking, { path: { bookingId: one.booking.id } }, '.invited-one-method')
  await call(tokens.parent, acceptInvite, { path: { bookingId: many.booking.id }, body: { allInSeries: false, method: 'venmo' } })
  await record('parent', tokens.parent, 'bookings.get', getBooking, { path: { bookingId: many.booking.id } }, '.series-waiting')

  const leoStudent = ((await call(tokens.coach, listClients, {}) as { items: { playerId: string; playerName: string }[] })).items.find((c) => c.playerName === 'Leo Kim')
  if (!leoStudent) throw new Error('Leo Kim is missing from the coach’s students.')
  const juniorId = (((await call(tokens.coach, listCoachSessions, { query: { days: 60 } })) as { items: { id: string; title: string }[] }).items).find((s) => s.title === 'Junior Development (10–14)')?.id
  if (!juniorId) throw new Error('Junior Development is missing from the seed.')
  const cashBooking = (await call(tokens.parent, createBooking, { body: { sessionId: juniorId, playerIds: [leoKid.id], method: 'cash' } }) as { booking: { id: string } })
  const leoBooking = (await call(tokens.coach, getBooking, { path: { bookingId: cashBooking.booking.id } }) as { booking: { sessionId: string } })
  await call(tokens.coach, markBookingPaid, { path: { bookingId: cashBooking.booking.id }, body: { method: 'cash' } })
  await record('coach', tokens.coach, 'sessions.roster', getRoster, { path: { sessionId: leoBooking.booking.sessionId } }, '.paid-outside')
  await record('coach', tokens.coach, 'clients.get', getClient, { path: { playerId: leoStudent.playerId } }, '.paid-outside')
  await record('coach', tokens.coach, 'money.month', getMoneyMonth, { path: { month: laMonth() } }, '.paid-outside')
  await record('coach', tokens.coach, 'bookings.changePaid', changeBookingPaid, { path: { bookingId: cashBooking.booking.id }, body: { method: 'venmo' } })
  if (campId) {
    const campRows = ((await call(tokens.coach, listEventRegistrations, { path: { eventId: campId } }) as { items: { registrationId: string; actions: { markPaid: boolean } }[] }).items)
    const owedCamp = campRows.find((r) => r.actions.markPaid)
    if (owedCamp) {
      await call(tokens.coach, markRegistrationPaid, { path: { registrationId: owedCamp.registrationId }, body: { method: 'venmo' } })
      await record('coach', tokens.coach, 'events.registrations', listEventRegistrations, { path: { eventId: campId } }, '.paid-outside')
    }
  }
  const drop = (await call(tokens.coach, createOffering, { body: { holidays: 'keep', kind: 'group', title: 'Drop-in clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: dayOut(9), startTime: '06:00', durationMinutes: 60, allowOverlap: true } }) as { offering: { id: string } })
  const dropView = (await call(tokens.coach, getOffering, { path: { offeringId: drop.offering.id } }) as { upcoming: { id: string }[] })
  const dropBooking = (await call(tokens.player, createBooking, { body: { sessionId: dropView.upcoming[0].id, method: 'cash' } }) as { booking: { id: string } })
  await call(tokens.coach, markBookingPaid, { path: { bookingId: dropBooking.booking.id }, body: { method: 'cash' } })
  await call(tokens.coach, cancelBooking, { path: { bookingId: dropBooking.booking.id }, body: {} })
  await call(tokens.coach, markBookingRefundSent, { path: { bookingId: dropBooking.booking.id }, body: {} })
  await record('coach', tokens.coach, 'bookings.markNotPaid', markBookingNotPaid, { path: { bookingId: dropBooking.booking.id } }, '.error-money-sent-back')

  const twoKids = ((await call(tokens.parent, listPlayers, {}) as { items: { id: string; guardianUserId: string | null; needsRatingOrTier: boolean }[] }).items)
    .filter((p) => p.guardianUserId && !p.needsRatingOrTier).slice(0, 2).map((p) => p.id)
  const group = (await call(tokens.coach, createOffering, { body: { holidays: 'keep', kind: 'group', title: 'Junior Squad', audience: 'juniors', capacity: 6, priceCents: 4000, methods: ['card', 'venmo'], cardTiming: 'at_booking', startDate: dayOut(10), startTime: '16:00', durationMinutes: 60, allowOverlap: true } }) as { offering: { id: string } })
  const squad = ((await call(tokens.coach, getOffering, { path: { offeringId: group.offering.id } }) as { upcoming: { id: string }[] })).upcoming[0].id
  await record('parent', tokens.parent, 'orders.quote', quoteOrder, { body: { sessionId: squad, playerIds: twoKids, method: 'card' } }, '.two-kids')
  await record('parent', tokens.parent, 'orders.quote', quoteOrder, { body: { sessionId: squad, playerIds: twoKids, method: 'venmo' } }, '.two-kids-venmo')
  const ordered = await record('parent', tokens.parent, 'bookings.create', createBooking, { body: { sessionId: squad, playerIds: twoKids, method: 'venmo' } }, '.two-kids', 'fixture-two-kids')
  const order = (ordered.body as { order?: { id: string }; bookings?: { id: string }[] } | undefined)
  if (order?.order && order.bookings) {
    await record('parent', tokens.parent, 'bookings.get', getBooking, { path: { bookingId: order.bookings[0].id } }, '.order')
    await record('parent', tokens.parent, 'orders.markSent', markOrderSent, { path: { orderId: order.order.id }, body: { method: 'venmo' } })
    await record('coach', tokens.coach, 'money.summary', getMoneySummary, {}, '.order-claim')
    await record('coach', tokens.coach, 'coach.todo', getCoachTodo, {}, '.order-claim')
    await record('coach', tokens.coach, 'orders.markPaid', markOrderPaid, { path: { orderId: order.order.id }, body: { method: 'venmo' } })
  }
  await record('parent', tokens.parent, 'bookings.create', createBooking, { body: { sessionId: squad, playerIds: twoKids, method: 'venmo' } }, '.retry', 'fixture-two-kids')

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
