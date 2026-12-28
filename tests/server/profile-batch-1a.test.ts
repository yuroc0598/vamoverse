import { addPackage, addCertification, setProgressLevel, createBooking, setLessonSkills, setLessonNote, addJunior, listPlayers } from '@/api/sdk.gen'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { webSession } from '../helpers/web'
import { webCookieName } from '@/web/cookies'
import { db, resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, startSession } from '../helpers/factories'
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
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))

const { default: PricesPage } = await import('@/app/(app)/me/prices/page')
const { default: NewPackPage } = await import('@/app/(app)/me/prices/packs/new/page')
const { default: EditPackPage } = await import('@/app/(app)/me/prices/packs/[id]/page')
const { default: CredentialsPage } = await import('@/app/(app)/settings/profile/credentials/page')
const { default: OpenClassesPage } = await import('@/app/(app)/settings/profile/open-classes/page')
const { default: ProgressPage } = await import('@/app/(app)/progress/page')
const { default: StudentsPage } = await import('@/app/(app)/students/page')
const { default: MePage } = await import('@/app/(app)/me/page')

beforeEach(resetDb)

async function signIn(userId: string) {
  const s = await webSession(userId)
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.cookie}` })
}
async function render(userId: string, component: unknown, props: Record<string, unknown> = {}): Promise<string> {
  await signIn(userId)
  return renderToStaticMarkup((await (component as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}), ...props })) as ReactElement)
}

describe('Lessons and prices', () => {
  it('lists one row per set rate with Save-behind sheets, packs, and All lessons and packs', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, rate_semi_private_cents = 5500 WHERE id = $1`, [coach.providerId])
    await as(coach)(addPackage, { body: { name: '10 private lessons', credits: 10, priceCents: 80000, durationMinutes: 60, kinds: ['private'] } })
    const html = await render(coach.userId, PricesPage)
    expect(html).toMatch(/<h1[^>]*>Lessons and prices<\/h1>/)
    expect(html).toContain('>Private 60 min<')
    expect(html).toContain('$90')
    expect(html).toContain('>Group · 2 players<')
    expect(html).toContain('$55 per player')
    expect(html).toContain('>Add a price<')
    expect(html).toContain('>Lesson packs<')
    expect(html).toContain('>10 private lessons<')
    expect(html).toContain('10 lessons · Private')
    expect(html).toContain('$800')
    expect(html).toContain('>New pack<')
    expect(html).toContain('>All lessons and packs<')
    expect(html).toContain('href="/lessons"')
    expect(html).not.toContain('role="dialog"')
  })

  it('a hitter sees Hitting and prices with the hitting rate only', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await db.query(`UPDATE providers SET hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1`, [hitter.providerId])
    const html = await render(hitter.userId, PricesPage)
    expect(html).toMatch(/<h1[^>]*>Hitting and prices<\/h1>/)
    expect(html).toContain('Paid hitting 60 min')
    expect(html).toContain('$50')
    expect(html).toContain('href="/hitting"')
  })

  it('hides Add a price once every rate is set, and keeps semi_private kinds and odd validity on edit', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, rate_semi_private_cents = 5500, rate_group_cents = 4000 WHERE id = $1`, [coach.providerId])
    const full = await render(coach.userId, PricesPage)
    expect(full).not.toContain('data-log="prices.add"')
    const { readFileSync } = await import('fs')
    const edit = readFileSync('src/app/(app)/me/prices/packs/[id]/page.tsx', 'utf8')
    expect(edit).not.toContain(`'semi_private' ? 'group'`)
    expect(edit).toContain(`k === 'semi_private'`)
    const form = readFileSync('src/app/(app)/me/prices/packs/pack-form.tsx', 'utf8')
    expect(form).toContain('kindsTouched')
    expect(form).toContain('validTouched')
    expect(form).toContain('pack && !kindsTouched ? pack.kinds : kinds')
    expect(form).toContain('pack && !validTouched ? pack.validDays : valid')
  })

  it('New pack and Edit pack render the pack form with Save', async () => {
    const coach = await makeProvider('Alex Rivera')
    const fresh = await render(coach.userId, NewPackPage)
    expect(fresh).toMatch(/<h1[^>]*>New pack<\/h1>/)
    for (const label of ['>Name<', '>Lesson type<', '>Number of lessons<', '>Valid for<', '>Show on my profile<']) expect(fresh, label).toContain(label)
    expect(fresh).toContain('Off hides it from sale; buyers keep their credits.')
    expect(fresh).toContain('>Save<')
    const pkg = await as(coach)(addPackage, { body: { name: '10 private lessons', credits: 10, priceCents: 80000, durationMinutes: 60, kinds: ['private'] } }) as { id: string }
    const edit = await render(coach.userId, EditPackPage, { params: Promise.resolve({ id: pkg.id }) })
    expect(edit).toMatch(/<h1[^>]*>Edit pack<\/h1>/)
    expect(edit).toContain('value="10 private lessons"')
    expect(edit).toContain('$80 per lesson')
    expect(edit).toContain('>Save<')
  })
})

describe('Credentials and Open classes', () => {
  it('lists credentials with Add a credential and keeps the fields in the sheet', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)(addCertification, { body: { name: 'USPTA', level: 'Elite', yearEarned: 2019, proofUrl: 'https://example.com/proof' } })
    const html = await render(coach.userId, CredentialsPage)
    expect(html).toMatch(/<h1[^>]*>Credentials<\/h1>/)
    expect(html).toContain('USPTA · Elite · 2019')
    expect(html).toContain('>Add a credential<')
    expect(html).toContain('href="https://example.com/proof"')
    expect(html).toContain('>Proof<')
    expect(html).not.toContain('role="dialog"')
  })

  it('lists the open group classes with links', async () => {
    const coach = await makeProvider('Alex Rivera')
    const html = await render(coach.userId, OpenClassesPage)
    expect(html).toMatch(/<h1[^>]*>Open classes<\/h1>/)
    expect(html).toContain('Nothing yet.')
  })

  it('renders class rows without nesting list items', async () => {
    const coach = await makeProvider('Alex Rivera')
    await makeSeries(coach, { kind: 'group', title: 'Saturday Clinic', capacity: 4 })
    const html = await render(coach.userId, OpenClassesPage)
    expect(html).toContain('Saturday Clinic')
    const tags = html.match(/<\/?li[\s>]/g) ?? []
    expect(tags.length).toBeGreaterThan(0)
    let depth = 0
    for (const tag of tags) {
      if (tag.startsWith('</')) depth -= 1
      else {
        expect(depth, tag).toBe(0)
        depth += 1
      }
    }
    expect(depth).toBe(0)
  })
})

describe('Progress', () => {
  it('shows the bold summary line, the web chart and no list or Past Sessions link', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, maya.playerId])
    for (const [skill, tier] of [['forehand', 4], ['mental', 2]] as const) {
      await as(coach)(setProgressLevel, { path: { playerId: maya.playerId, skill }, body: { tier } })
    }
    const html = await render(maya.userId, ProgressPage)
    expect(html).toMatch(/<h1[^>]*>Progress<\/h1>/)
    expect(html).toMatch(/aria-label="Me"[^>]*href="\/me"|href="\/me"[^>]*aria-label="Me"/)
    expect(html).toContain('>Forehand 4</span>')
    expect(html).toContain('whitespace-nowrap')
    expect(html).toContain('Mental 2')
    expect(html).toContain('data-log="progress.chart"')
    expect(html.match(/data-skill="/g) ?? []).toHaveLength(8)
    expect(html).not.toContain('>Past Sessions<')
    expect(html).not.toContain('>History<')
  })

  it('lists History rows with the kind icon, skills, one note line and See all', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const group = await makeSeries(coach, { title: 'Saturday Clinic', startTime: '10:00' })
    const booked = await as(maya)(createBooking, { body: { sessionId: group.sessionIds[0] } })
    await startSession(group.sessionIds[0], 72)
    await as(coach)(setLessonSkills, { path: { sessionId: group.sessionIds[0], playerId: maya.playerId }, body: { skills: ['volley', 'footwork'] } })
    await as(coach)(setLessonNote, { path: { sessionId: group.sessionIds[0], playerId: maya.playerId }, body: { note: 'Split step before every ball.\nNext week: second serve.' } })
    const solo = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0, title: 'Private' })
    await as(maya)(createBooking, { body: { sessionId: solo.sessionIds[0] } })
    await startSession(solo.sessionIds[0], 30)
    const html = await render(maya.userId, ProgressPage)
    expect(html).toContain('>History<')
    expect(html).toContain('Saturday Clinic')
    expect(html).toContain('Volley · Footwork')
    expect(html).toContain('Split step before every ball.')
    expect(html).not.toContain('Next week: second serve.')
    expect(html).toContain('bg-[#F0EAFA]')
    expect(html).toContain('bg-[#E7F0FB]')
    expect(html).toContain('>See all<')
    expect(html).toContain(`/sessions/detail?side=play&amp;session=${group.sessionIds[0]}&amp;booking=${booked.booking.id}`)
  })

  it('asks a parent to pick the child first, then switches name, sentence, chart and history together', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await as(dave)(addJunior, { body: { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } })
    await as(dave)(addJunior, { body: { displayName: 'Leo Kim', birthDate: '2018-04-12', guardianConsent: true, level: { tier: 'green_ball' } } })
    const kids = (await as(dave)(listPlayers)).items.filter((p) => p.guardianUserId)
    const noah = kids.find((p) => p.displayName === 'Noah Kim')!
    const leo = kids.find((p) => p.displayName === 'Leo Kim')!
    for (const kid of [noah, leo]) {
      await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, kid.id])
    }
    await as(coach)(setProgressLevel, { path: { playerId: noah.id, skill: 'forehand' }, body: { tier: 4 } })
    await as(coach)(setProgressLevel, { path: { playerId: noah.id, skill: 'mental' }, body: { tier: 2 } })
    await as(coach)(setProgressLevel, { path: { playerId: leo.id, skill: 'serve' }, body: { tier: 5 } })
    await as(coach)(setProgressLevel, { path: { playerId: leo.id, skill: 'return' }, body: { tier: 1 } })
    const sheet = await render(dave.userId, ProgressPage)
    expect(sheet).toContain('role="dialog"')
    expect(sheet).toContain('>Noah Kim<')
    expect(sheet).toContain('>Leo Kim<')
    expect(sheet).toContain('data-log="progress.pick"')
    const noahPage = await render(dave.userId, ProgressPage, { searchParams: Promise.resolve({ k: noah.id }) })
    expect(noahPage).not.toContain('role="dialog"')
    expect(noahPage).toContain('>Noah Kim<')
    expect(noahPage).toContain('Forehand 4')
    expect(noahPage).toContain('data-log="progress.switch"')
    expect(noahPage).toContain('before:-inset-y-[2px]')
    const leoPage = await render(dave.userId, ProgressPage, { searchParams: Promise.resolve({ k: leo.id }) })
    expect(leoPage).toContain('>Leo Kim<')
    expect(leoPage).toContain('Serve 5')
    expect(leoPage).toContain('Return 1')
    expect(leoPage).not.toContain('Forehand 4')
  })

  it('adds the playing parent as the last sheet row and a Me button, and skips both without own lessons', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await as(dave)(addJunior, { body: { displayName: 'Noah Kim', birthDate: '2016-01-05', guardianConsent: true, level: { tier: 'green_ball' } } })
    const before = await render(dave.userId, ProgressPage)
    expect(before).not.toContain('>Dave Kim<')
    expect(before).not.toContain('>Me<')
    const series = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0, title: 'Private' })
    await as(dave)(createBooking, { body: { sessionId: series.sessionIds[0] } })
    await startSession(series.sessionIds[0], 30)
    const sheet = await render(dave.userId, ProgressPage)
    expect(sheet).toContain('>Dave Kim<')
    expect(sheet.indexOf('>Dave Kim<')).toBeGreaterThan(sheet.indexOf('>Noah Kim<'))
    expect(sheet).toContain('>Me<')
    const keys = [...sheet.matchAll(/progress\?k=([A-Za-z0-9_]+)/g)].map((m) => m[1])
    const mine = await render(dave.userId, ProgressPage, { searchParams: Promise.resolve({ k: keys[keys.length - 1] }) })
    expect(mine).toContain('>History<')
  })

  it('shows the no-levels line when lessons exist but no levels yet', async () => {    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const series = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], priceCents: 0, title: 'Private' })
    await as(maya)(createBooking, { body: { sessionId: series.sessionIds[0] } })
    await startSession(series.sessionIds[0], 30)
    const html = await render(maya.userId, ProgressPage)
    expect(html).toContain('No levels yet. The coach adds them after a lesson.')
    expect(html).not.toContain('Strongest:')
    expect(html).toContain('>History<')
  })

  it('keeps the first-lesson line when no lesson so far', async () => {
    const maya = await makeUser('Maya Chen')
    const html = await render(maya.userId, ProgressPage)
    expect(html).toContain('Levels show here after the first lesson.')
    expect(html).not.toContain('>History<')
  })

  it('names the first skill on tied highs, the last on tied lows, in bold, and stays silent when all levels match', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, maya.playerId])
    for (const [skill, tier] of [['forehand', 4], ['backhand', 4], ['serve', 1], ['return', 1]] as const) {
      await as(coach)(setProgressLevel, { path: { playerId: maya.playerId, skill }, body: { tier } })
    }
    const tied = await render(maya.userId, ProgressPage)
    expect(tied).toContain('<strong')
    expect(tied).toContain('>Forehand 4</span>')
    expect(tied).toContain('whitespace-nowrap')
    expect(tied).toContain('Return 1')
    const sam = await makeUser('Sam Lee')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking')`, [coach.providerId, sam.playerId])
    for (const [skill, tier] of [['forehand', 2], ['backhand', 2], ['serve', 2]] as const) {
      await as(coach)(setProgressLevel, { path: { playerId: sam.playerId, skill }, body: { tier } })
    }
    expect(await render(sam.userId, ProgressPage)).not.toContain('Strongest:')
  })
})

describe('Me tiles', () => {
  it('shows counts with the next and last times from bookings', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const upcoming = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], title: 'Up', startTime: '10:00' })
    await as(maya)(createBooking, { body: { sessionId: upcoming.sessionIds[0] } })
    const done = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], title: 'Done', startTime: '14:00' })
    await as(maya)(createBooking, { body: { sessionId: done.sessionIds[0] } })
    await startSession(done.sessionIds[0], 48)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [done.sessionIds[0]])
    const player = await render(maya.userId, MePage)
    expect(player).toMatch(/1 · Next [A-Z][a-z]{2} \d{1,2}(:\d{2})? [AP]M/)
    expect(player).toMatch(/1 · Last [A-Z][a-z]{2} \d{1,2}/)
    const mine = await render(coach.userId, MePage)
    expect(mine).toMatch(/1 · Next [A-Z][a-z]{2} \d{1,2}(:\d{2})? [AP]M/)
  })
})

describe('Students search', () => {
  it('starts filtered from ?q= and survives Back', async () => {
    const coach = await makeProvider('Alex Rivera')
    const amy = await makeUser('Amy Park')
    const series = await makeSeries(coach, { kind: 'private', capacity: 1, methods: [], title: 'Lesson' })
    await as(amy)(createBooking, { body: { sessionId: series.sessionIds[0] } })
    const miss = await render(coach.userId, StudentsPage, { searchParams: Promise.resolve({ q: 'zzz-no-match' }) })
    expect(miss).toContain('value="zzz-no-match"')
    expect(miss).toContain('No matches.')
    expect(miss).not.toContain('Amy Park')
    const hit = await render(coach.userId, StudentsPage, { searchParams: Promise.resolve({ q: 'amy' }) })
    expect(hit).toContain('value="amy"')
    expect(hit).toContain('Amy Park')
  })
})
