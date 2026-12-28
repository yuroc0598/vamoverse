import { daysFromToday } from '../helpers/days'
import { updateCoachSettings, addCourt, addCertification, addPackage, addJunior, listPlayers, createBooking, createEvent, publishEvent, getHostedEvent, registerForEvent, updatePayMethods, buyPackage, markPurchasePaid } from '@/api/sdk.gen'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { ProviderView } = await import('@/app/(public)/p/[slug]/provider-view')

beforeEach(resetDb)

async function view(viewerId: string | null, slug: string, props: Record<string, unknown> = {}): Promise<string> {
  if (viewerId) {
    const s = await webSession(viewerId)
    request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
  } else request.headers = new Headers({ host: 'localhost:3000' })
  return renderToStaticMarkup((await ProviderView({ slug, invite: null, from: null, ...props })) as ReactElement)
}

async function slugOf(providerId: string): Promise<string> {
  const [row] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [providerId])
  return row.slug
}

async function seedCoach() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)(updateCoachSettings, { body: { bio: 'Former college player.', homeArea: 'Fremont', ratePrivateCents: 9000, privateMinutes: 60, rateSemiPrivateCents: 5500, rateGroupCents: 4500 } })
  await as(coach)(addCourt, { body: { name: 'Fremont Tennis Center' } })
  await as(coach)(addCertification, { body: { name: 'USPTA', level: 'Elite', yearEarned: 2019, proofUrl: 'https://example.com/proof' } })
  await as(coach)(addPackage, { body: { name: '10 private lessons', credits: 10, priceCents: 80000, validDays: 180, durationMinutes: 60, kinds: ['private'] } })
  const group = await makeSeries(coach, { kind: 'group', title: 'Adult Advanced Group', capacity: 8, priceCents: 4500, methods: ['card'], repeatWeekdays: [6] })
  return { coach, group, slug: await slugOf(coach.providerId) }
}

describe('a coach page', () => {
  it('passes a valid for= child id to the booking links and drops any other id', async () => {
    const { slug } = await seedCoach()
    const dave = await makeUser('Dave Kim')
    await as(dave)(addJunior, { body: { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } })
    const noah = (await as(dave)(listPlayers)).items.find((p) => p.guardianUserId)!
    const withFor = await view(dave.userId, slug, { forParam: noah.id })
    expect(withFor).toMatch(/\/s\/ses_[\w]+\?date=\d{4}-\d{2}-\d{2}&amp;for=ply_[\w]+/)
    expect(withFor).toMatch(/\/s\/ses_[\w]+\?for=ply_[\w]+/)
    const ken = await makeUser('Ken Tan')
    const dropped = await view(dave.userId, slug, { forParam: ken.playerId })
    expect(dropped).not.toContain('for=')
    const plain = await view(dave.userId, slug)
    expect(plain).not.toContain('for=')
  })

  it('shows the rating with the short system name and wraps long names', async () => {
    const { coach, slug } = await seedCoach()
    await db.query(`UPDATE players SET utr_singles = 9.4 WHERE user_id = $1`, [coach.userId])
    await as(coach)(addCourt, { body: { name: 'Court 4 · Fremont Tennis Center, Central Park' } })
    const html = await view((await makeUser('Maya Chen')).userId, slug)
    expect(html).toContain('UTR 9.4')
    expect(html).not.toContain('UTR_SINGLES')
    expect(html).toContain('Court 4 · Fremont Tennis Center, Central Park')
    expect(html).not.toContain('flex-1 truncate')
    expect(html).not.toContain('block truncate')
    expect(html).toContain('data-ep-page')
  })

  it('points Book, courts, offers and Full calendar at the book page with for', async () => {
    const { slug } = await seedCoach()
    const dave = await makeUser('Dave Kim')
    await as(dave)(addJunior, { body: { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } })
    const noah = (await as(dave)(listPlayers)).items.find((p) => p.guardianUserId)!
    const html = await view(dave.userId, slug, { forParam: noah.id })
    expect(html).toContain(`href="/p/${slug}/book?for=${noah.id}"`)
    const plain = await view(dave.userId, slug)
    expect(plain).toContain(`href="/p/${slug}/book"`)
    expect(plain).not.toContain('/book?for=')
  })

  it('shows the dark top with the numbers and Book, Follow and Message for a stranger', async () => {
    const { slug } = await seedCoach()
    const maya = await makeUser('Maya Chen')
    const html = await view(maya.userId, slug)
    expect(html).toContain('Alex Rivera')
    expect(html).toContain('@')
    expect(html).toContain('linear-gradient(135deg,#24473B,#4F7463)')
    expect(html).toContain('>Following<')
    expect(html).toContain('>Followers<')
    expect(html).toContain('>Book<')
    expect(html).toContain('>Follow<')
    expect(html).toContain('>Message<')
    expect(html).toContain('data-log="coachPage.menu"')
    expect(html).toContain('data-log="coachPage.photo"')
    expect(html).toContain('Where Alex teaches')
    expect(html).toContain('Fremont Tennis Center')
    expect(html).toContain('data-log="coachPage.court"')
    expect(html).toContain(`href="/p/${slug}/book"`)
    expect(html).not.toContain('maps.google.com')
    expect(html).toContain('What Alex offers')
    expect(html).toContain('Private 60 min')
    expect(html).toContain('Group · 2 players')
    expect(html).not.toContain('Group, up to 4 players')
    expect(html).toContain('$90')
    expect(html).toContain('Lesson packs')
    expect(html).toContain('10 private lessons')
    expect(html).toContain('$800')
    expect(html).toContain('>Buy<')
    expect(html).toContain('Credentials')
    expect(html).toContain('USPTA · Elite · 2019')
    expect(html).toContain('data-log="coachPage.proof"')
    expect(html).toContain('Open classes')
    expect(html).toContain('Adult Advanced Group')
    expect(html).toMatch(/\/s\/ses_[\w]+\?date=\d{4}-\d{2}-\d{2}/)
    expect(html).toContain('Full calendar')
    expect(html).toContain('md:max-w-[205px]')
  })

  it('carries from= back to the coach page on class and free-time links', async () => {
    const { slug } = await seedCoach()
    const html = await view((await makeUser('Maya Chen')).userId, slug)
    const from = `from=${encodeURIComponent(`/p/${slug}`)}`.replace(/\//g, '\\/')
    expect(html).toMatch(new RegExp(`\\/s\\/ses_[\\w]+\\?date=\\d{4}-\\d{2}-\\d{2}&amp;${from}`))
    expect(html).toMatch(new RegExp(`\\/s\\/ses_[\\w]+\\?${from}`))
  })

  it('sends the back arrow to the page the viewer came from, or Find', async () => {
    const { slug } = await seedCoach()
    const maya = await makeUser('Maya Chen')
    const from = await view(maya.userId, slug, { from: '/me/following' })
    expect(from).toContain('href="/me/following"')
    const direct = await view(maya.userId, slug)
    expect(direct).toContain('href="/find"')
    expect(direct).not.toContain('/find?')
  })

  it('moves the state to the top right for somebody the viewer follows, and shows only Follow after a block', async () => {
    const { coach, slug } = await seedCoach()
    const maya = await makeUser('Maya Chen')
    await db.query(`INSERT INTO follows(follower_user_id, followed_user_id, source) VALUES ($1, $2, 'tap')`, [maya.userId, coach.userId])
    const following = await view(maya.userId, slug)
    expect(following).toContain('>Following<')
    expect(following).toContain('>Follower<')
    expect(following).not.toContain('>Followers<')
    expect(following).toContain('>Book<')
    expect(following).not.toContain('data-log="coachPage.follow">Follow<')
    await db.query(`INSERT INTO user_blocks(blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [maya.userId, coach.userId])
    await db.query(`DELETE FROM follows WHERE follower_user_id = $1`, [maya.userId])
    const blocked = await view(maya.userId, slug)
    expect(blocked).toContain('>Follow<')
    expect(blocked).not.toContain('coachPage.book')
    expect(blocked).not.toContain('coachPage.message')
  })

  it('works signed out, with sign-in links and no numbers', async () => {
    const { slug } = await seedCoach()
    const html = await view(null, slug)
    expect(html).toContain('Alex Rivera')
    expect(html).toContain('/login?next=')
    expect(html).not.toContain('>Following<')
    expect(html).toContain('data-log="coachPage.menu"')
  })

  it('shows the coach themself no Book, Follow or Message', async () => {
    const { coach, slug } = await seedCoach()
    const html = await view(coach.userId, slug)
    expect(html).toContain('Alex Rivera')
    expect(html).not.toContain('coachPage.book')
    expect(html).not.toContain('coachPage.follow')
    expect(html).not.toContain('coachPage.message')
    expect(html).toContain('data-log="coachPage.menu"')
    expect(html).not.toContain('coachPage.photo')
  })

  it('names the booked child on a class row while the card payment is unfinished', async () => {
    const { coach, slug } = await seedCoach()
    await verifySafety(coach)
    const { sessionIds: [juniorSession] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 8, methods: ['card'], priceCents: 4500, repeatWeekdays: [6] })
    const dave = await makeUser('Dave Kim')
    await as(dave)(addJunior, { body: { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } })
    const noah = (await as(dave)(listPlayers)).items.find((p) => p.guardianUserId)!
    await as(dave)(createBooking, { body: { sessionId: juniorSession, playerIds: [noah.id] } })
    const html = await view(dave.userId, slug)
    expect(html).toContain('Noah is in')
  })

  it('lists a camp as a row inside Open classes with a Full calendar row at the end', async () => {
    const { coach, slug } = await seedCoach()
    const { verifySafety } = await import('../helpers/factories')
    await verifySafety(coach)
    const detail = await as(coach)(createEvent, { body: { locationName: 'Rally Park', title: 'Summer Junior Camp', audience: 'juniors', methods: ['card'], capacity: 20, schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '15:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 25500 }] } }) as { event: { id: string } }
    await as(coach)(publishEvent, { path: { eventId: detail.event.id } })
    await db.query(`UPDATE events SET listed = true WHERE id = $1`, [detail.event.id])
    const html = await view((await makeUser('Maya Chen')).userId, slug)
    expect(html).toContain('Summer Junior Camp')
    expect(html).toContain('data-log="coachPage.camp"')
    expect(html).toContain('data-log="coachPage.fullCalendar"')
    expect(html).toContain(`href="/p/${slug}/book"`)
    expect(html).not.toContain('Camps and tournaments')
  })

  it('names who is in on a camp row, or You’re in for oneself', async () => {
    const { coach, slug } = await seedCoach()
    const { verifySafety } = await import('../helpers/factories')
    await verifySafety(coach)
    const detail = await as(coach)(createEvent, { body: { locationName: 'Rally Park', title: 'Summer Junior Camp', audience: 'all', methods: ['card'], capacity: 20, schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '15:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 25500 }] } }) as { event: { id: string } }
    await as(coach)(publishEvent, { path: { eventId: detail.event.id } })
    await db.query(`UPDATE events SET listed = true WHERE id = $1`, [detail.event.id])
    const optionId = (await as(coach)(getHostedEvent, { path: { eventId: detail.event.id } })).options[0].id
    const maya = await makeUser('Maya Chen')
    await as(maya)(addJunior, { body: { displayName: 'Lily Chen', birthDate: '2018-03-10', guardianConsent: true, level: { tier: 'red_ball' } } })
    const lily = (await as(maya)(listPlayers)).items.find((p) => p.guardianUserId)!
    await as(maya)(registerForEvent, { path: { eventId: detail.event.id }, body: { photoConsent: true, method: 'card', entries: [{ playerId: lily.id, optionId }] } })
    const html = await view(maya.userId, slug)
    expect(html).toContain('Lily is in')
    const sam = await makeProvider('Sam Lee', { coaching: false, hitting: true })
    const mine = (await as(sam)(listPlayers)).items.find((p) => !p.guardianUserId)!
    await as(sam)(registerForEvent, { path: { eventId: detail.event.id }, body: { photoConsent: true, method: 'card', entries: [{ playerId: mine.id, optionId }] } })
    const self = await view(sam.userId, slug)
    expect(self).toContain('You’re in')
  })

  it('reopens the pack sheet with a notice after the payment page was closed', async () => {
    const { coach, slug } = await seedCoach()
    await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
    const [pack] = await db.query<{ id: string }>(`SELECT id FROM packages WHERE provider_id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    const bought = await as(maya)(buyPackage, { path: { packageId: pack.id }, body: { method: 'venmo' } }) as { purchase: { id: string } }
    const html = await view(maya.userId, slug, { packParam: bought.purchase.id, paymentParam: 'cancelled' })
    expect(html).toContain('Payment not finished. Nothing was charged.')
    expect(html).toContain('10 private lessons with Alex')
  })

  it('keeps checking a pending pack with no pay button', async () => {
    const { coach, slug } = await seedCoach()
    await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
    const [pack] = await db.query<{ id: string }>(`SELECT id FROM packages WHERE provider_id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    const bought = await as(maya)(buyPackage, { path: { packageId: pack.id }, body: { method: 'venmo' } }) as { purchase: { id: string } }
    const html = await view(maya.userId, slug, { packParam: bought.purchase.id })
    expect(html).toContain('Checking your payment.')
    expect(html).toContain('10 private lessons with Alex')
    expect(html).not.toContain('Pay $')
  })

  it('names the bought pack with lessons left once the coach confirmed', async () => {
    const { coach, slug } = await seedCoach()
    await as(coach)(updatePayMethods, { body: { venmoHandle: 'alex-tennis' } })
    const [pack] = await db.query<{ id: string }>(`SELECT id FROM packages WHERE provider_id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    const bought = await as(maya)(buyPackage, { path: { packageId: pack.id }, body: { method: 'venmo' } }) as { purchase: { id: string } }
    await as(coach)(markPurchasePaid, { path: { purchaseId: bought.purchase.id } })
    await db.query(`INSERT INTO payments (id, provider_id, payer_user_id, purpose, package_purchase_id, amount_cents, mode, status, processor, paid_at, idempotency_key) VALUES ('pay_packtest1', $1, $2, 'package', $3, 80000, 'checkout', 'succeeded', 'stripe', now() - interval '1 minute', 'idem-packtest-1')`, [coach.providerId, maya.userId, bought.purchase.id])
    const html = await view(maya.userId, slug, { packParam: bought.purchase.id })
    expect(html).toContain('bought. You have 10 left.')
  })

  it('shows the junior private price with minutes and no per-player', async () => {
    const { coach, slug } = await seedCoach()
    await db.query(`UPDATE providers SET rate_junior_private_cents = 7000, private_minutes = 60 WHERE id = $1`, [coach.providerId])
    const html = await view((await makeUser('Maya Chen')).userId, slug)
    expect(html).toContain('Junior private 60 min')
    expect(html).toContain('$70')
    expect(html).not.toContain('$70 per player')
  })

  it('shows a hitter the hitting titles and the footer line', async () => {    const sam = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await as(sam)(addCourt, { body: { name: 'Central Park Courts' } })
    const html = await view((await makeUser('Maya Chen')).userId, await slugOf(sam.providerId))
    expect(html).toContain('Where Sam hits')
    expect(html).toContain('Paid hitting is rallies and point play')
  })
})

describe('open classes off hides the part but keeps Full calendar (115)', () => {
  const setOff = (userId: string) => db.query(
    `INSERT INTO profile_line_visibility (owner_user_id, line, visible, updated_at) VALUES ($1, 'openClasses', false, now())
     ON CONFLICT (owner_user_id, line) DO UPDATE SET visible = false, updated_at = now()`, [userId])

  async function seedCamp(coach: { userId: string; providerId: string }, title: string) {
    const { verifySafety } = await import('../helpers/factories')
    await verifySafety(coach as never)
    const detail = await as(coach as never)(createEvent, { body: { locationName: 'Rally Park', title, audience: 'juniors', methods: ['card'], capacity: 20, schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '15:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 25500 }] } }) as { event: { id: string } }
    await as(coach as never)(publishEvent, { path: { eventId: detail.event.id } })
    await db.query(`UPDATE events SET listed = true WHERE id = $1`, [detail.event.id])
  }

  it('off as Dave: no heading, no classes or camps, only the Full calendar row, no empty text', async () => {
    const { coach, slug } = await seedCoach()
    await seedCamp(coach, 'Summer Junior Camp')
    await setOff(coach.userId)
    const html = await view((await makeUser('Dave Kim')).userId, slug)
    expect(html).not.toContain('Open classes')
    expect(html).not.toContain('Adult Advanced Group')
    expect(html).not.toContain('Summer Junior Camp')
    expect(html).toContain('data-log="coachPage.fullCalendar"')
    expect(html).not.toContain('No open lessons right now')
  })

  it('off as a visitor: the same', async () => {
    const { coach, slug } = await seedCoach()
    await seedCamp(coach, 'Summer Junior Camp')
    await setOff(coach.userId)
    const html = await view(null, slug)
    expect(html).not.toContain('Open classes')
    expect(html).not.toContain('Summer Junior Camp')
    expect(html).toContain('data-log="coachPage.fullCalendar"')
    expect(html).not.toContain('No open lessons right now')
  })

  it('off as Alex himself: everything as today', async () => {
    const { coach, slug } = await seedCoach()
    await seedCamp(coach, 'Summer Junior Camp')
    await setOff(coach.userId)
    const html = await view(coach.userId, slug)
    expect(html).toContain('Open classes')
    expect(html).toContain('Adult Advanced Group')
    expect(html).toContain('Summer Junior Camp')
  })

  it('on with one hidden class: the rest as today', async () => {
    const { coach, slug } = await seedCoach()
    const second = await makeSeries(coach, { kind: 'group', title: '3.5 Doubles Clinic', capacity: 4, priceCents: 4000, methods: ['card'], repeatWeekdays: [0] })
    await db.query(`INSERT INTO my_page_hidden_offerings (provider_id, offering_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [coach.providerId, (second.offering as { id: string }).id])
    const html = await view((await makeUser('Dave Kim')).userId, slug)
    expect(html).toContain('Open classes')
    expect(html).toContain('Adult Advanced Group')
    expect(html).not.toContain('3.5 Doubles Clinic')
    expect(html).toContain('data-log="coachPage.fullCalendar"')
  })

  it('a coach without classes and camps keeps the empty text as today', async () => {
    const coach = await makeProvider('Alex Rivera')
    const html = await view((await makeUser('Dave Kim')).userId, await slugOf(coach.providerId))
    expect(html).not.toContain('Open classes')
    expect(html).toContain('No open lessons right now')
  })
})
