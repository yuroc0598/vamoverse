import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const notes = async (userId: string, kind: string) =>
  db.query<{ title: string; body: string; link: string }>(`SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at`, [userId, kind])

type Division = { label: string; format: 'singles' | 'doubles'; gender?: string; capacity?: number; ageMin?: number | null; ageMax?: number | null; level?: Record<string, unknown> | null }

async function match(divisions: Division[], opts: { coach?: ProviderActor; audience?: 'adults' | 'juniors' | 'all'; publish?: boolean } = {}) {
  const coach = opts.coach ?? await makeProvider()
  const detail = await as(coach)('events.create', {
    kind: 'match', title: 'Fall Open', audience: opts.audience ?? 'adults', methods: [], capacity: 300,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
    options: divisions.map((d) => ({
      label: d.label, priceCents: 0, capacity: d.capacity ?? 16,
      division: { format: d.format, gender: d.gender ?? 'open', ageMin: d.ageMin ?? null, ageMax: d.ageMax ?? null, level: d.level ?? null },
    })),
  } as never)
  if (opts.publish !== false) await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id })
  return { coach, eventId: detail.event.id, options: view.options }
}

const enter = (player: Actor, eventId: string, optionId: string, extra: Record<string, unknown> = {}) =>
  as(player)('events.register', { eventId, optionId, playerId: player.playerId, photoConsent: true, ...extra } as never)

async function rate(player: Actor, values: { utr?: number; wtn?: number; gender?: string }) {
  await db.query(`UPDATE players SET utr_singles = $2, wtn = $3, tier = CASE WHEN $2::numeric IS NULL AND $3::numeric IS NULL THEN tier END, gender = COALESCE($4, gender) WHERE id = $1`,
    [player.playerId, values.utr ?? null, values.wtn ?? null, values.gender ?? null])
}

async function players(n: number, prefix = 'P') {
  const out: Actor[] = []
  for (let i = 1; i <= n; i++) out.push(await makeUser(`${prefix}${i} Player`))
  return out
}

describe('match divisions', () => {
  it('creates a match whose options are divisions, with their own limits', async () => {
    const coach = await makeProvider()
    await expect(match([{ label: 'Open', format: 'singles', capacity: 129 }], { coach })).rejects.toMatchObject({ details: { reason: 'division_invalid' } })
    await expect(match([{ label: 'Doubles', format: 'doubles', capacity: 15 }], { coach })).rejects.toMatchObject({ details: { reason: 'division_invalid' } })
    await expect(match([{ label: 'Boys', format: 'singles', gender: 'boys' }], { coach })).rejects.toMatchObject({ details: { reason: 'division_invalid' } })
    const m = await match([
      { label: 'Men’s 4.0', format: 'singles', gender: 'men', level: { system: 'ntrp', min: 3.5, max: 4.0 } },
      { label: 'Open doubles', format: 'doubles', capacity: 32 },
    ], { coach })
    expect(m.options[0].division).toEqual({
      format: 'singles', gender: 'men', ageMin: null, ageMax: null, level: { system: 'ntrp', min: 3.5, max: 4, tiers: null, requireLinkedRating: false },
      entries: 0, unpaired: 0, drawStatus: 'none', drawLinkLabel: 'Run the draw',
    })
    const card = (await as(null)('find.events', { kind: 'match' }))[0]
    expect(card).toMatchObject({ kind: 'match', spotsLeft: null, levels: [{ system: 'ntrp', min: 3.5, max: 4 }] })
    const camp = as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10, refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(20), startTime: '09:00', endTime: '12:00' },
      options: [{ label: 'Day', priceCents: 0, division: { format: 'singles', gender: 'open' } }],
    } as never)
    await expect(camp).rejects.toMatchObject({ details: { reason: 'option_invalid' } })
  })

  it('keeps divisions through edits, and locks singles/doubles once people enter', async () => {
    const m = await match([{ label: 'Open', format: 'singles' }])
    await as(m.coach)('events.update', { eventId: m.eventId, title: 'Fall Open 2' })
    expect((await as(m.coach)('events.get', { eventId: m.eventId })).options[0].division).toMatchObject({ format: 'singles', gender: 'open' })
    const option = { id: m.options[0].id, label: 'Open', priceCents: 0, capacity: 16 }
    await expect(as(m.coach)('events.update', { eventId: m.eventId, options: [option] } as never)).rejects.toMatchObject({ details: { reason: 'division_invalid' } })
    await enter(await makeUser('Ann Entrant'), m.eventId, m.options[0].id)
    await expect(as(m.coach)('events.update', { eventId: m.eventId, options: [{ ...option, division: { format: 'doubles', gender: 'open' } }] } as never))
      .rejects.toMatchObject({ details: { reason: 'division_locked' } })
  })

  it('checks gender and age on Dec 31 of the event year', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const m = await match([{ label: 'Girls 12U', format: 'singles', gender: 'girls', ageMax: 12 }], { coach, audience: 'juniors' })
    const mom = await makeUser('Mom')
    const year = Number(daysFromToday(14).slice(0, 4))
    const add = (displayName: string, birthDate: string, gender: string) =>
      as(mom)('family.addJunior', { displayName, birthDate, gender, signatureName: 'Mom', consent: true, level: { tier: 'green_ball' } } as never)
    await add('Ana Lee', `${year - 12}-12-31`, 'female')
    await add('Bea Lee', `${year - 13}-12-31`, 'female')
    await add('Cal Lee', `${year - 10}-06-01`, 'male')
    const page = await as(mom)('events.view', { eventId: m.eventId })
    const by = (name: string) => page.family.find((p) => p.displayName === name)!.options[0]
    expect(by('Ana Lee')).toMatchObject({ eligible: true })
    expect(by('Bea Lee')).toMatchObject({ eligible: false, reason: 'too_old' })
    expect(by('Cal Lee')).toMatchObject({ eligible: false, reason: 'gender' })
  })
})

describe('doubles pairs', () => {
  it('pairs through a partner link, blocks the draw while anyone is unpaired, and lets hosts pair and unpair', async () => {
    const m = await match([{ label: 'Open doubles', format: 'doubles' }])
    const div = m.options[0].id
    const [ann, ben, cat, dan] = await players(4)
    const a = await enter(ann, m.eventId, div)
    const aDetail = await as(ann)('events.registration', { registrationId: a.registration.id })
    expect(aDetail.partnerLink).toMatch(new RegExp(`/e/${m.eventId}\\?option=${div}&partner=[A-Za-z0-9_-]{8}$`))
    const code = new URL(aDetail.partnerLink!).searchParams.get('partner')!
    expect((await as(null)('events.view', { eventId: m.eventId, partner: code })).partnerInvite).toEqual({ optionId: div, optionLabel: 'Open doubles', partnerName: 'P1 P.', valid: true })
    const b = await enter(ben, m.eventId, div, { partner: { inviteCode: code } })
    expect(b.message).toContain('Partner confirmed')
    expect((await as(ann)('events.registration', { registrationId: a.registration.id }))).toMatchObject({ partnerLink: null, partnerName: 'P2 Player' })
    expect(await notes(ann.userId, 'event.paired')).toHaveLength(1)
    await expect(enter(cat, m.eventId, div, { partner: { inviteCode: code } })).rejects.toMatchObject({ details: { reason: 'partner_taken' } })
    const c = await enter(cat, m.eventId, div, { partner: { lookingForPartner: true } })
    const d = await enter(dan, m.eventId, div)
    let rows = await as(m.coach)('events.registrations', { eventId: m.eventId })
    expect(rows.find((r) => r.registrationId === c.registration.id)).toMatchObject({ partnerRegistrationId: null, lookingForPartner: true })
    expect(rows.find((r) => r.registrationId === a.registration.id)).toMatchObject({ partnerRegistrationId: b.registration.id, partnerName: 'P2 Player' })
    expect((await as(m.coach)('events.get', { eventId: m.eventId })).options[0].division).toMatchObject({ entries: 4, unpaired: 2 })
    await expect(as(m.coach)('draws.generate', { optionId: div, format: 'single_elimination', seeding: 'random' })).rejects.toMatchObject({ details: { reason: 'unpaired_entries' } })
    await as(m.coach)('events.pair', { registrationId: c.registration.id, partnerRegistrationId: d.registration.id })
    await expect(as(m.coach)('events.pair', { registrationId: c.registration.id, partnerRegistrationId: a.registration.id })).rejects.toMatchObject({ details: { reason: 'partner_taken' } })
    await as(m.coach)('events.unpair', { registrationId: d.registration.id })
    rows = await as(m.coach)('events.registrations', { eventId: m.eventId })
    expect(rows.find((r) => r.registrationId === c.registration.id)).toMatchObject({ partnerRegistrationId: null, lookingForPartner: true })
    await as(m.coach)('events.pair', { registrationId: c.registration.id, partnerRegistrationId: d.registration.id })
    await as(dan)('events.cancelRegistration', { registrationId: d.registration.id })
    expect((await notes(cat.userId, 'event.paired')).at(-1)!.title).toBe('P3 Player needs a new partner')
    rows = await as(m.coach)('events.registrations', { eventId: m.eventId })
    expect(rows.find((r) => r.registrationId === c.registration.id)).toMatchObject({ partnerRegistrationId: null, lookingForPartner: true })
    await as(m.coach)('events.removeRegistration', { registrationId: c.registration.id, refund: 'none' })
    await expect(as(m.coach)('draws.generate', { optionId: div, format: 'single_elimination', seeding: 'rating' })).rejects.toMatchObject({ details: { reason: 'too_few_entries' } })
  })

  it('pairs a waitlisted partner-link sign-up when they get a spot, if the partner is still free', async () => {
    const m = await match([{ label: 'Doubles', format: 'doubles', capacity: 2 }])
    const div = m.options[0].id
    const [ann, ben, cat] = await players(3)
    const a = await enter(ann, m.eventId, div)
    const c = await enter(cat, m.eventId, div, { partner: { lookingForPartner: true } })
    const code = new URL((await as(ann)('events.registration', { registrationId: a.registration.id })).partnerLink!).searchParams.get('partner')!
    const b = await enter(ben, m.eventId, div, { partner: { inviteCode: code } })
    expect(b.registration.status).toBe('waitlisted')
    expect(b.message).toContain('paired with your partner when you get a spot')
    await as(cat)('events.cancelRegistration', { registrationId: c.registration.id })
    expect(await as(ben)('events.registration', { registrationId: b.registration.id })).toMatchObject({ registration: { status: 'confirmed' }, partnerName: 'P1 Player' })
    expect((await as(m.coach)('events.get', { eventId: m.eventId })).options[0].division).toMatchObject({ entries: 2, unpaired: 0 })
  })

  it('leaves the pairing to a host when the partner was paired with someone else meanwhile', async () => {
    const m = await match([{ label: 'Doubles', format: 'doubles', capacity: 2 }])
    const div = m.options[0].id
    const [ann, ben, cat, dan] = await players(4)
    const a = await enter(ann, m.eventId, div)
    const c = await enter(cat, m.eventId, div)
    const code = new URL((await as(ann)('events.registration', { registrationId: a.registration.id })).partnerLink!).searchParams.get('partner')!
    const b = await enter(ben, m.eventId, div, { partner: { inviteCode: code } })
    const d = await enter(dan, m.eventId, div)
    await as(m.coach)('events.pair', { registrationId: a.registration.id, partnerRegistrationId: c.registration.id })
    await db.query(`UPDATE event_options SET capacity = 4 WHERE id = $1`, [div])
    await as(dan)('events.cancelRegistration', { registrationId: d.registration.id })
    expect(await as(ben)('events.registration', { registrationId: b.registration.id })).toMatchObject({ registration: { status: 'confirmed' }, partnerName: null, partnerLink: expect.any(String) })
    const rows = await as(m.coach)('events.registrations', { eventId: m.eventId })
    expect(rows.find((r) => r.registrationId === b.registration.id)!.actions.pair).toBe(true)
  })

  it('checks doubles UTR first in doubles divisions, singles UTR first elsewhere', async () => {
    const m = await match([{ label: 'Doubles 8+', format: 'doubles', level: { system: 'utr', min: 8 } }, { label: 'Singles 8+', format: 'singles', level: { system: 'utr', min: 8 } }])
    const p = await makeUser('Dee Doubles')
    await db.query(`UPDATE players SET utr_singles = 7, utr_doubles = 9, tier = NULL WHERE id = $1`, [p.playerId])
    const page = await as(p)('events.view', { eventId: m.eventId })
    const [dbl, sgl] = page.family[0].options
    expect(dbl).toMatchObject({ eligible: true })
    expect(sgl).toMatchObject({ eligible: false, reason: 'level_below' })
    await db.query(`UPDATE players SET utr_doubles = NULL WHERE id = $1`, [p.playerId])
    expect((await as(p)('events.view', { eventId: m.eventId })).family[0].options[0]).toMatchObject({ eligible: false, reason: 'level_below' })
  })

  it('seeds doubles by the pair average, and WTN lower-is-better', async () => {
    const m = await match([{ label: 'Doubles', format: 'doubles', level: { system: 'wtn' } }, { label: 'Singles', format: 'singles', level: { system: 'wtn', tiers: ['advanced'] } }])
    const [dbl, sgl] = [m.options[0].id, m.options[1].id]
    const ps = await players(6)
    const wtns = [10, 30, 15, 16, 20, 21]
    for (const [i, p] of ps.entries()) await rate(p, { wtn: wtns[i] })
    const regs = []
    for (const p of ps) regs.push((await enter(p, m.eventId, dbl)).registration.id)
    for (let i = 0; i < 6; i += 2) await as(m.coach)('events.pair', { registrationId: regs[i], partnerRegistrationId: regs[i + 1] })
    const view = await as(m.coach)('draws.generate', { optionId: dbl, format: 'round_robin', seeding: 'rating' })
    expect(view.entries.map((e) => [e.seed, e.seedRating])).toEqual([[1, 15.5], [2, 20], [3, 20.5]])
    const s = await players(3, 'S')
    await rate(s[0], { wtn: 25 })
    await rate(s[1], { wtn: 12 })
    await db.query(`UPDATE players SET tier = 'advanced' WHERE id = $1`, [s[2].playerId])
    for (const p of s) await enter(p, m.eventId, sgl)
    const single = await as(m.coach)('draws.generate', { optionId: sgl, format: 'single_elimination', seeding: 'rating' })
    expect(single.entries.map((e) => e.names[0])).toEqual(['S2 Player', 'S1 Player', 'S3 Player'])
  })
})

describe('draws and results', () => {
  async function singlesDraw(n: number, format: 'single_elimination' | 'round_robin' = 'single_elimination') {
    const m = await match([{ label: 'Open singles', format: 'singles', capacity: 32 }])
    const div = m.options[0].id
    const ps = await players(n)
    for (const [i, p] of ps.entries()) await rate(p, { utr: 12 - i * 0.5 })
    for (const p of ps) await enter(p, m.eventId, div)
    const draft = await as(m.coach)('draws.generate', { optionId: div, format, seeding: 'rating' })
    return { ...m, div, ps, draft }
  }

  it('builds a seeded bracket with byes that advance, publishes it, and notifies on times and courts', async () => {
    const { coach, eventId, div, ps, draft } = await singlesDraw(6)
    expect(draft.status).toBe('draft')
    expect(draft.rounds.map((r) => [r.label, r.matches.length])).toEqual([['Quarterfinal', 4], ['Semifinal', 2], ['Final', 1]])
    const qf = draft.rounds[0].matches
    expect(qf.map((mm) => [mm.a?.seed ?? mm.a?.key, mm.b?.seed ?? mm.b?.key])).toEqual([[1, 'bye'], [4, 5], [2, 'bye'], [3, 6]])
    expect(qf[0]).toMatchObject({ status: 'completed', outcome: 'bye', winner: 'a', scoreLabel: 'Bye' })
    expect(draft.rounds[1].matches[0].a?.seed).toBe(1)
    await expect(as(null)('draws.view', { eventId, optionId: div })).rejects.toMatchObject({ code: 'not_found' })
    const order = [...draft.entries].reverse().map((e) => e.key)
    const manual = await as(coach)('draws.setSeeds', { optionId: div, order })
    expect(manual.rounds[0].matches[0].a?.names).toEqual(['P6 Player'])
    await expect(as(coach)('draws.setSeeds', { optionId: div, order: order.slice(1) })).rejects.toMatchObject({ details: { reason: 'seeds_invalid' } })
    await as(coach)('draws.generate', { optionId: div, format: 'single_elimination', seeding: 'rating' })
    const live = (await as(coach)('draws.view', { eventId, optionId: div })).rounds[0].matches[1]
    expect((await as(coach)('draws.view', { eventId, optionId: div })).timezone).toBe('America/Los_Angeles')
    await as(coach)('matches.schedule', { matchId: live.id, startsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(), courtLabel: 'Court 3' })
    expect(await notes(ps[3].userId, 'match.scheduled')).toHaveLength(0)
    const published = await as(coach)('draws.publish', { optionId: div })
    expect(published.status).toBe('published')
    for (const p of ps) expect(await notes(p.userId, 'draw.published')).toEqual([expect.objectContaining({ link: `/e/${eventId}/draws/${div}` })])
    const later = new Date(Date.now() + 14 * 86_400_000 + 3_600_000).toISOString()
    const scheduled = await as(coach)('matches.schedule', { matchId: live.id, startsAt: later, courtLabel: 'Court 4' })
    expect(scheduled).toMatchObject({ status: 'scheduled', courtLabel: 'Court 4' })
    const [n] = await notes(ps[3].userId, 'match.scheduled')
    expect(n.body).toContain('Court 4')
    expect(n.body).toMatch(/^Your match: .+ · Court 4\.$/)
    expect(await notes(ps[4].userId, 'match.scheduled')).toHaveLength(1)
    expect((await as(null)('draws.view', { eventId, optionId: div })).permissions).toEqual({ canRunDraw: false, canScore: false })
    await expect(as(coach)('draws.generate', { optionId: div, format: 'round_robin', seeding: 'random' })).rejects.toMatchObject({ details: { reason: 'draw_published' } })
  })

  it('advances winners, allows corrections until the next match is played, and refuses bad scores', async () => {
    const { coach, eventId, div, draft } = await singlesDraw(4)
    await as(coach)('draws.publish', { optionId: div })
    const [sf1, sf2] = draft.rounds[0].matches
    const final = draft.rounds[1].matches[0]
    await expect(as(coach)('matches.result', { matchId: sf1.id, outcome: 'completed', winner: 'a', sets: [{ a: 4, b: 6 }, { a: 3, b: 6 }] })).rejects.toMatchObject({ details: { reason: 'score_invalid' } })
    await expect(as(coach)('matches.result', { matchId: final.id, outcome: 'completed', winner: 'a', sets: [{ a: 6, b: 0 }, { a: 6, b: 0 }] })).rejects.toMatchObject({ details: { reason: 'match_not_ready' } })
    let view = await as(coach)('matches.result', { matchId: sf1.id, outcome: 'completed', winner: 'b', sets: [{ a: 6, b: 4 }, { a: 6, b: 7, tiebreak: 5 }], matchTiebreak: { a: 8, b: 10 } })
    let f = view.rounds[1].matches[0]
    expect(view.rounds[0].matches[0].scoreLabel).toBe('4-6 7-6(5) [10-8]')
    expect(f.a?.key).toBe(sf1.b!.key)
    view = await as(coach)('matches.result', { matchId: sf1.id, outcome: 'retired', winner: 'a', sets: [{ a: 6, b: 4 }, { a: 2, b: 1 }] })
    f = view.rounds[1].matches[0]
    expect(f.a?.key).toBe(sf1.a!.key)
    expect(view.rounds[0].matches[0].scoreLabel).toBe('6-4 2-1 ret.')
    await as(coach)('matches.result', { matchId: sf2.id, outcome: 'walkover', winner: 'a' })
    await as(coach)('matches.result', { matchId: f.id, outcome: 'completed', winner: 'b', sets: [{ a: 1, b: 6 }, { a: 2, b: 6 }] })
    await expect(as(coach)('matches.result', { matchId: sf1.id, outcome: 'completed', winner: 'b', sets: [{ a: 0, b: 6 }, { a: 0, b: 6 }] })).rejects.toMatchObject({ details: { reason: 'next_match_played' } })
    await expect(as(coach)('matches.clearResult', { matchId: sf1.id })).rejects.toMatchObject({ details: { reason: 'next_match_played' } })
    view = await as(coach)('matches.clearResult', { matchId: f.id })
    view = await as(coach)('matches.clearResult', { matchId: sf1.id })
    expect(view.rounds[0].matches[0]).toMatchObject({ status: 'pending', outcome: null, winner: null, scoreLabel: null })
    expect(view.rounds[1].matches[0].a).toBeNull()
    expect((await as(null)('draws.view', { eventId, optionId: div })).rounds[1].matches[0].a).toBeNull()
  })

  it('gives walkovers for withdrawals after the draw, and stops offers and new entries', async () => {
    const m = await match([{ label: 'Open singles', format: 'singles', capacity: 4 }, { label: 'Second', format: 'singles', capacity: 8 }])
    const div = m.options[0].id
    const ps = await players(6)
    for (const [i, p] of ps.entries()) await rate(p, { utr: 12 - i })
    const regs = []
    for (const p of ps) regs.push((await enter(p, m.eventId, div)).registration)
    expect(regs[4].status).toBe('waitlisted')
    await as(m.coach)('events.withdraw', { registrationId: regs[3].id })
    expect((await as(ps[4])('events.registration', { registrationId: regs[4].id })).registration.status).toBe('confirmed')
    const draft = await as(m.coach)('draws.generate', { optionId: div, format: 'single_elimination', seeding: 'rating' })
    expect(draft.entries.map((e) => e.names[0])).toEqual(['P1 Player', 'P2 Player', 'P3 Player', 'P5 Player'])
    expect((await as(ps[5])('events.registration', { registrationId: regs[5].id })).registration.status).toBe('expired')
    const late = await makeUser('Late Comer')
    await expect(enter(late, m.eventId, div)).rejects.toMatchObject({ details: { reason: 'draw_made' } })
    const targets = await as(m.coach)('events.moveTargets', { registrationId: regs[0].id })
    expect(targets.targets.find((t) => t.optionId === m.options[1].id)).toMatchObject({ allowed: false, reason: 'draw_made' })
    await expect(as(m.coach)('events.unpair', { registrationId: regs[0].id })).rejects.toMatchObject({ details: { reason: 'not_paired' } })
    await as(m.coach)('draws.publish', { optionId: div })
    await as(m.coach)('events.withdraw', { registrationId: regs[2].id })
    let view = await as(m.coach)('draws.view', { eventId: m.eventId, optionId: div })
    const sf2 = view.rounds[0].matches.find((mm) => mm.a?.seed === 2 || mm.b?.seed === 2)!
    expect(sf2).toMatchObject({ status: 'completed', outcome: 'walkover', scoreLabel: 'W/O' })
    expect(view.rounds[1].matches[0].b?.names).toEqual(['P2 Player'])
    await as(m.coach)('events.withdraw', { registrationId: regs[1].id })
    const sf1 = view.rounds[0].matches.find((mm) => mm.a?.seed === 1)!
    view = await as(m.coach)('matches.result', { matchId: sf1.id, outcome: 'completed', winner: 'a', sets: [{ a: 6, b: 1 }, { a: 6, b: 1 }] })
    expect(view.rounds[1].matches[0]).toMatchObject({ status: 'completed', outcome: 'walkover', winner: 'a' })
    expect(view.entries.map((e) => e.names[0])).toContain('P3 Player')
  })

  it('ranks round-robin standings', async () => {
    const { coach, div, eventId, draft } = await singlesDraw(3, 'round_robin')
    expect(draft.rounds.map((r) => [r.label, r.matches.length])).toEqual([['Round 1', 1], ['Round 2', 1], ['Round 3', 1]])
    const all = draft.rounds.flatMap((r) => r.matches)
    const seedOf = (e: { seed: number | null } | null) => e!.seed
    for (const mm of all) {
      await as(coach)('matches.result', { matchId: mm.id, outcome: 'completed', winner: seedOf(mm.a)! < seedOf(mm.b)! ? 'a' : 'b', sets: [mm.a, mm.a].map(() => (seedOf(mm.a)! < seedOf(mm.b)! ? { a: 6, b: 3 } : { a: 3, b: 6 })) })
    }
    const view = await as(coach)('draws.view', { eventId, optionId: div })
    expect(view.standings!.map((s) => [s.rank, s.entry.seed, s.wins, s.losses, s.setsWon, s.setsLost, s.gamesWon])).toEqual([[1, 1, 2, 0, 4, 0, 24], [2, 2, 1, 1, 2, 2, 18], [3, 3, 0, 2, 0, 4, 12]])
  })
})

describe('who sees what', () => {
  it('masks juniors for everyone but hosts (a family sees its own players), shows hosts No photos; next match in events.mine', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const m = await match([{ label: '14U', format: 'singles', ageMax: 14 }], { coach, audience: 'juniors' })
    const div = m.options[0].id
    const year = Number(daysFromToday(14).slice(0, 4))
    const parents = await players(2, 'Parent')
    const kids = []
    for (const [i, p] of parents.entries()) {
      await as(p)('family.addJunior', { displayName: `Kid${i + 1} Smith`, birthDate: `${year - 12}-03-01`, signatureName: p.displayName, consent: true, level: { tier: 'green_ball' } } as never)
      const kid = (await as(p)('family.list', {} as never) as { id: string; displayName: string }[]).find((k) => k.displayName.startsWith('Kid'))!
      kids.push(kid)
      await as(p)('events.register', { eventId: m.eventId, optionId: div, playerId: kid.id, photoConsent: i === 0 })
    }
    await as(coach)('draws.generate', { optionId: div, format: 'single_elimination', seeding: 'random' })
    await as(coach)('draws.publish', { optionId: div })
    const guest = await as(null)('draws.view', { eventId: m.eventId, optionId: div })
    expect(guest.entries.map((e) => e.names[0]).sort()).toEqual(['Kid1 S.', 'Kid2 S.'])
    expect(guest.entries[0].noPhotos).toBeUndefined()
    const entrant = await as(parents[0])('draws.view', { eventId: m.eventId, optionId: div })
    expect(entrant.entries.map((e) => e.names[0]).sort()).toEqual(['Kid1 Smith', 'Kid2 S.'])
    const host = await as(coach)('draws.view', { eventId: m.eventId, optionId: div })
    expect(host.entries.find((e) => e.names[0] === 'Kid2 Smith')!.noPhotos).toEqual([true])
    expect(host.permissions).toEqual({ canRunDraw: true, canScore: true })
    const [mine] = await as(parents[0])('events.mine', {})
    expect(mine.nextMatch).toMatchObject({ roundLabel: 'Final', optionId: div, divisionLabel: '14U', status: 'pending' })
    expect([mine.nextMatch!.a!.names[0], mine.nextMatch!.b!.names[0]].sort()).toEqual(['Kid1 Smith', 'Kid2 S.'])
  })
})
