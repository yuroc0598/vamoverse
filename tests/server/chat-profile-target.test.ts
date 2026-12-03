import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { identityLeaks } from '../helpers/mentions'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz')])
  const kid = await addKid(dana, 'Leo Cruz')
  const patUser = await makeUser('Pat Lee', { onboard: false })
  const patCoach = (await as(patUser)('onboarding.complete', { displayName: 'Pat Lee', adult: true, offersCoaching: true, offersHitting: false, playsTennis: true, level: { tier: 'intermediate' } }))!.actor as ProviderActor
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  const sessionId = series.sessionIds[0]
  for (const who of [maya, sam, olive]) await as(who)('bookings.create', { sessionId })
  await as(dana)('bookings.create', { sessionId, playerIds: [kid.id] })
  await as(patCoach)('bookings.create', { sessionId })
  const { threadId } = await as(coach)('messages.start', { offeringId: series.offering.id })
  await as(sam)('messages.setShowName', { threadId, show: true })
  for (const [who, text] of [[coach, 'Welcome'], [maya, 'Hi from Maya'], [sam, 'Hi from Sam'], [olive, 'Hi from Olive'], [dana, 'Hi from Dana'], [patCoach, 'Hi from Pat']] as const) {
    await as(who)('messages.send', { threadId, body: text })
  }
  await as(maya)('messages.members', { threadId })
  const aliases = { maya: ['Swift Heron', 'Heron'], olive: ['Quiet Otter', 'Otter'], dana: ['Brisk Falcon', 'Falcon'], patCoach: ['Gentle Yak', 'Yak'], sam: ['Mellow Stork', 'Stork'] } as const
  await db.query(`UPDATE conversation_members SET alias_noun = 'tmp-' || user_id WHERE conversation_id = $1`, [threadId])
  for (const [who, [alias, noun]] of [[maya, aliases.maya], [olive, aliases.olive], [dana, aliases.dana], [patCoach, aliases.patCoach], [sam, aliases.sam]] as const) {
    await db.query(`UPDATE conversation_members SET alias = $3, alias_noun = $4 WHERE conversation_id = $1 AND user_id = $2`, [threadId, who.userId, alias, noun])
  }
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  const patSlug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [patCoach.userId]))[0].slug
  return { coach, maya, sam, olive, dana, kid, patCoach, threadId, slug, patSlug, fixtureAliases: Object.values(aliases).map(([alias]) => alias as string) }
}

type W = Awaited<ReturnType<typeof world>>
const texts = async (who: Actor, w: W) => (await as(who)('messages.read', { threadId: w.threadId })).messages.filter((m) => m.kind === 'text')
const byBody = (rows: Awaited<ReturnType<typeof texts>>, body: string) => rows.find((m) => m.body === body)!

describe('shownAs and profile target in group chat', () => {
  it('the coach sees real identities; clients get a person target, the coach and other providers get provider pages, a guardian never becomes a child', async () => {
    const w = await world()
    const rows = await texts(w.coach, w)
    expect(byBody(rows, 'Welcome')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug: w.slug } })
    for (const [body, who] of [['Hi from Maya', w.maya], ['Hi from Sam', w.sam], ['Hi from Olive', w.olive]] as const) {
      expect(byBody(rows, body)).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'person', playerId: who.playerId } })
    }
    expect(byBody(rows, 'Hi from Dana')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(byBody(rows, 'Hi from Pat')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug: w.patSlug } })
    const members = (await as(w.coach)('messages.members', { threadId: w.threadId })).members
    expect(members.find((m) => m.label === 'Dana Cruz')).toMatchObject({ shownAs: 'real', profile: null })
    expect(members.find((m) => m.label === 'Maya Chen')).toMatchObject({ shownAs: 'real', profile: { type: 'person', playerId: w.maya.playerId } })
    expect(members.find((m) => m.label === 'Alex Rivera')).toMatchObject({ shownAs: 'real', profile: { type: 'provider', slug: w.slug } })
    const targets = [...rows.map((m) => m.senderProfile), ...members.map((m) => m.profile)].filter((t) => t?.type === 'person').map((t) => (t as { playerId: string }).playerId)
    expect(targets).not.toContain(w.kid.id)
    expect(targets.length).toBeGreaterThan(0)
  })

  it('a regular member sees the coach as a provider page, an opted-in member as real with no route, and anonymous members as aliases with no target', async () => {
    const w = await world()
    const rows = await texts(w.maya, w)
    expect(byBody(rows, 'Welcome')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug: w.slug } })
    expect(byBody(rows, 'Hi from Sam')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(byBody(rows, 'Hi from Maya')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    for (const body of ['Hi from Olive', 'Hi from Dana', 'Hi from Pat']) expect(byBody(rows, body)).toMatchObject({ senderShownAs: 'alias', senderProfile: null })
    expect(JSON.stringify(rows)).not.toContain(w.patSlug)
    const members = (await as(w.maya)('messages.members', { threadId: w.threadId })).members
    expect(members.filter((m) => m.shownAs === 'alias').every((m) => m.profile === null)).toBe(true)
    expect(members.find((m) => m.label === 'Sam Okafor')).toMatchObject({ shownAs: 'real', profile: null })
    expect(members.find((m) => m.label === 'Alex Rivera')).toMatchObject({ shownAs: 'real', coach: true, profile: { type: 'provider', slug: w.slug } })
  })

  const surfacesFor = async (w: W, viewer: Actor) => JSON.parse(JSON.stringify({
    read: await as(viewer)('messages.read', { threadId: w.threadId }),
    members: await as(viewer)('messages.members', { threadId: w.threadId }),
    threads: await as(viewer)('messages.threads', {}),
  })) as Record<string, unknown>
  const hiddenFor = (w: W, viewer: Actor) => ({
    names: [w.olive.displayName, w.olive.username, ...(viewer === w.dana ? [] : ['Leo Cruz', 'Leo'])],
    ids: [w.olive.userId, w.olive.playerId!, ...(viewer === w.dana ? [] : [w.dana.userId, w.kid.id])],
  })
  const leaksFor = async (w: W, viewer: Actor, allowed: string[]) => {
    const surfaces = await surfacesFor(w, viewer)
    return Object.fromEntries(Object.entries(surfaces).map(([surface, value]) => [surface, identityLeaks(value, hiddenFor(w, viewer), allowed)]))
  }

  it('leaks nothing about aliased members or children: no name, username, user id or player id in the response, for a member, an opted-in member, the parent and another provider', async () => {
    const w = await world()
    const pinned = (await as(w.maya)('messages.members', { threadId: w.threadId })).members
    expect(pinned.filter((m) => m.shownAs === 'alias').map((m) => m.label).sort()).toEqual(['Brisk Falcon', 'Gentle Yak', 'Quiet Otter'])
    expect(pinned.filter((m) => m.shownAs === 'real').map((m) => m.label).sort()).toEqual(['Alex Rivera', 'Maya Chen', 'Sam Okafor'])
    for (const viewer of [w.maya, w.sam, w.dana]) {
      expect(await leaksFor(w, viewer, w.fixtureAliases)).toEqual({ read: [], members: [], threads: [] })
    }
    const patSurfaces = await surfacesFor(w, w.patCoach)
    for (const value of Object.values(patSurfaces)) expect(identityLeaks(value, { names: ['Leo Cruz', 'Leo', w.olive.displayName, w.olive.username], ids: [w.olive.userId, w.olive.playerId!, w.kid.id, w.dana.userId] }, w.fixtureAliases)).toEqual([])
  })

  it('the broad assertion fails for a real name marked as an alias and for a hidden id inside an otherwise allowlisted label, because the allowlist is fixture-owned', async () => {
    const w = await world()
    const setAlias = (alias: string) => db.query(`UPDATE conversation_members SET alias = $3 WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.olive.userId, alias])
    await setAlias('Leo Cruz')
    const injectedName = await leaksFor(w, w.maya, w.fixtureAliases)
    expect(injectedName.members.length + injectedName.read.length).toBeGreaterThan(0)
    const smuggled = `Quiet Otter ${w.kid.id}`
    await setAlias(smuggled)
    const injectedId = await leaksFor(w, w.maya, [...w.fixtureAliases, smuggled])
    expect(injectedId.members.length + injectedId.read.length).toBeGreaterThan(0)
    await setAlias('Quiet Otter')
    expect(await leaksFor(w, w.maya, w.fixtureAliases)).toEqual({ read: [], members: [], threads: [] })
  })

  it('a parent sees the same as a regular member: aliases for others, no kid target, no route for opted-in members', async () => {
    const w = await world()
    const rows = await texts(w.dana, w)
    expect(byBody(rows, 'Hi from Dana')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(byBody(rows, 'Hi from Maya')).toMatchObject({ senderShownAs: 'alias', senderProfile: null })
    expect(byBody(rows, 'Hi from Sam')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(byBody(rows, 'Welcome')).toMatchObject({ senderProfile: { type: 'provider', slug: w.slug } })
    const members = (await as(w.dana)('messages.members', { threadId: w.threadId })).members
    expect(JSON.stringify(members)).not.toContain(w.kid.id)
  })

  it('another provider who is only a member gets provider pages for providers and nothing for people outside their own client list', async () => {
    const w = await world()
    const rows = await texts(w.patCoach, w)
    expect(byBody(rows, 'Welcome')).toMatchObject({ senderProfile: { type: 'provider', slug: w.slug } })
    expect(byBody(rows, 'Hi from Pat')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug: w.patSlug } })
    expect(byBody(rows, 'Hi from Sam')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(byBody(rows, 'Hi from Maya')).toMatchObject({ senderShownAs: 'alias', senderProfile: null })
  })

  it('a non-member is denied exactly as before and learns nothing', async () => {
    const w = await world()
    const stranger = await makeUser('Rae Outsider')
    await expect(as(stranger)('messages.read', { threadId: w.threadId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(stranger)('messages.members', { threadId: w.threadId })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('profile targets match the destination ACL', () => {
  it('every emitted target opens for its viewer and an unauthorized provider gets not found for the same person', async () => {
    const w = await world()
    const rows = await texts(w.coach, w)
    const people = rows.map((m) => m.senderProfile).filter((t): t is { type: 'person'; playerId: string } => t?.type === 'person')
    expect(people.length).toBeGreaterThanOrEqual(3)
    for (const target of people) {
      await expect(as(w.coach)('people.get', { playerId: target.playerId })).resolves.toBeDefined()
      await expect(as(w.patCoach)('people.get', { playerId: target.playerId })).rejects.toMatchObject({ code: 'not_found' })
    }
    for (const viewer of [w.coach, w.maya, w.patCoach]) {
      const providers = (await texts(viewer, w)).map((m) => m.senderProfile).filter((t): t is { type: 'provider'; slug: string } => t?.type === 'provider')
      expect(providers.length).toBeGreaterThan(0)
      for (const target of providers) await expect(as(viewer)('schedule.public', { slug: target.slug })).resolves.toBeDefined()
    }
  })

  it('the guardian’s kid is a client of the coach but is never emitted, and the coach’s own people page for the kid stays the existing route', async () => {
    const w = await world()
    await expect(as(w.coach)('people.get', { playerId: w.kid.id })).resolves.toBeDefined()
    const all = JSON.stringify({ read: await texts(w.coach, w), members: (await as(w.coach)('messages.members', { threadId: w.threadId })).members.map((m) => ({ profile: m.profile })) })
    expect(all).not.toContain(w.kid.id)
  })
})

describe('the identity check itself', () => {
  const hidden = { names: ['Leo Cruz', 'Leo', 'leo.cruz'], ids: ['plr_abc123'] }
  const label = (value: string) => ({ members: [{ label: value, shownAs: 'alias' }] })

  it('accepts only the complete expected generated alias in its authorized display field', () => {
    expect(identityLeaks(label('Gleaming Leopard'), hidden, ['Gleaming Leopard'])).toEqual([])
    expect(identityLeaks({ senderName: 'Gleaming Leopard' }, hidden, ['Gleaming Leopard'])).toEqual([])
    for (const alias of ['Leopards', 'Nimble Leopard 2', 'XLeo']) expect(identityLeaks(label(alias), hidden, [alias])).toEqual([])
    expect(identityLeaks({ body: 'Gleaming Leopard waved' }, hidden, ['Gleaming Leopard'])).toEqual([])
  })

  it('rejects uppercase and lowercase names, username variants, concatenations and exact ids anywhere else', () => {
    for (const value of ['LEO', 'leo', 'Leo', 'Leo Cruz', 'LEO CRUZ', 'leo.cruz', 'LeoCruz', 'leo_cruz', 'LEOCRUZ', 'Cruz, Leo.']) {
      expect(identityLeaks(label(value), hidden, []).length).toBeGreaterThan(0)
      expect(identityLeaks({ lastMessage: value }, hidden, ['Gleaming Leopard']).length).toBeGreaterThan(0)
    }
    expect(identityLeaks({ profile: { type: 'person', playerId: 'PLR_ABC123' } }, hidden, []).length).toBeGreaterThan(0)
    expect(identityLeaks({ title: 'x plr_abc123 y' }, hidden, []).length).toBeGreaterThan(0)
  })

  it('checks ids before any alias exemption', () => {
    const id = 'plr_abc123'
    expect(identityLeaks({ label: `Quiet Otter ${id}` }, hidden, [`Quiet Otter ${id}`]).length).toBeGreaterThan(0)
    expect(identityLeaks({ senderName: `Quiet Otter ${id.toUpperCase()}` }, hidden, [`Quiet Otter ${id.toUpperCase()}`]).length).toBeGreaterThan(0)
    expect(identityLeaks({ label: 'Quiet Otter' }, hidden, ['Quiet Otter'])).toEqual([])
  })

  it('does not mask alias text elsewhere: an injected child name next to an allowed alias, in a body, a preview or a different field, is still caught', () => {
    expect(identityLeaks({ body: 'Gleaming Leopard says Leo Cruz' }, hidden, ['Gleaming Leopard']).length).toBeGreaterThan(0)
    expect(identityLeaks({ lastMessage: 'Leo Cruz' }, hidden, ['Gleaming Leopard', 'Leo Cruz']).length).toBeGreaterThan(0)
    expect(identityLeaks({ title: 'Gleaming Leopard', subtitle: 'LeoCruz' }, hidden, ['Gleaming Leopard']).length).toBeGreaterThan(0)
    expect(identityLeaks(label('Gleaming Leopard Leo'), hidden, ['Gleaming Leopard']).length).toBeGreaterThan(0)
  })
})

describe('the identity check against real responses with a forced alias', () => {
  it('accepts a deterministic Leopard alias in its display field and rejects an injected child name or target', async () => {
    const w = await world()
    const setAlias = (alias: string, noun: string) => db.query(`UPDATE conversation_members SET alias = $3, alias_noun = $4 WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.olive.userId, alias, `forced-${noun}`])
    const view = async () => JSON.parse(JSON.stringify({
      read: await as(w.maya)('messages.read', { threadId: w.threadId }),
      members: await as(w.maya)('messages.members', { threadId: w.threadId }),
      threads: await as(w.maya)('messages.threads', {}),
    }))
    const hidden = { names: ['Leo Cruz', 'Leo', 'leo.cruz', 'LeoCruz'], ids: [w.kid.id] }
    await setAlias('Gleaming Leopard', 'Leopard')
    const ok = await view()
    expect(JSON.stringify(ok.members)).toContain('Gleaming Leopard')
    expect(identityLeaks(ok, hidden, ['Gleaming Leopard'])).toEqual([])
    for (const injected of ['Leo Cruz', 'LEO', 'LeoCruz', 'leo.cruz']) {
      await setAlias(injected, 'Cruz')
      expect(identityLeaks(await view(), hidden, ['Gleaming Leopard']).length).toBeGreaterThan(0)
    }
    await setAlias('Gleaming Leopard', 'Leopard')
    const targeted = await view()
    targeted.members.members[0].profile = { type: 'person', playerId: w.kid.id }
    expect(identityLeaks(targeted, hidden, ['Gleaming Leopard']).length).toBeGreaterThan(0)
  })
})

describe('person targets need an active client and an active adult player', () => {
  it('an archived client gets no person target in read and members, an adult player cannot be removed, a removed child never becomes a target, and an active client still does', async () => {
    const w = await world()
    const mayaTarget = { type: 'person', playerId: w.maya.playerId }
    const before = await texts(w.coach, w)
    expect(byBody(before, 'Hi from Maya').senderProfile).toEqual(mayaTarget)

    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [w.maya.playerId])
    const archived = await texts(w.coach, w)
    expect(byBody(archived, 'Hi from Maya')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect((await as(w.coach)('messages.members', { threadId: w.threadId })).members.find((m) => m.label === 'Maya Chen')).toMatchObject({ shownAs: 'real', profile: null })
    expect(byBody(archived, 'Hi from Sam').senderProfile).toEqual({ type: 'person', playerId: w.sam.playerId })

    await db.query(`UPDATE clients SET status = 'active' WHERE player_id = $1`, [w.maya.playerId])
    expect(byBody(await texts(w.coach, w), 'Hi from Maya').senderProfile).toEqual(mayaTarget)

    await expect(db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.maya.playerId])).rejects.toThrow(/players_removed_kid_check/)
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [w.kid.id])
    const afterKidRemoved = await texts(w.coach, w)
    expect(byBody(afterKidRemoved, 'Hi from Dana')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(byBody(afterKidRemoved, 'Hi from Maya').senderProfile).toEqual(mayaTarget)
    expect(JSON.stringify((await as(w.coach)('messages.members', { threadId: w.threadId })).members.map((m) => m.profile))).not.toContain(w.kid.id)
  })

  it('a provider target does not depend on bookability', async () => {
    const w = await world()
    await db.query(`UPDATE providers SET pay_setup_at = NULL, payouts_enabled = false, charges_enabled = false WHERE user_id = $1`, [w.patCoach.userId])
    const rows = await texts(w.maya, w)
    expect(byBody(rows, 'Welcome')).toMatchObject({ senderProfile: { type: 'provider', slug: w.slug } })
    const members = (await as(w.coach)('messages.members', { threadId: w.threadId })).members
    expect(members.find((m) => m.label === 'Pat Lee')).toMatchObject({ profile: { type: 'provider', slug: w.patSlug } })
  })
})

describe('Send versus Read', () => {
  it('Send returns shownAs real and no target; a following read supplies the allowed target', async () => {
    const w = await world()
    const coachSent = await as(w.coach)('messages.send', { threadId: w.threadId, body: 'Second note' })
    expect(coachSent).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    const mayaSent = await as(w.maya)('messages.send', { threadId: w.threadId, body: 'Maya again' })
    expect(mayaSent).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    const rows = await texts(w.coach, w)
    expect(byBody(rows, 'Second note')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug: w.slug } })
    expect(byBody(rows, 'Maya again')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'person', playerId: w.maya.playerId } })
    expect(byBody(await texts(w.sam, w), 'Maya again')).toMatchObject({ senderShownAs: 'alias', senderProfile: null })
  })
})

describe('shownAs and profile target in 1:1 chats and generated lines', () => {
  it('shows both sides as real with provider and client targets, and gives generated lines none', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const dana = await makeUser('Dana Cruz')
    const kid = await addKid(dana, 'Leo Cruz')
    const lesson = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all', startTime: '17:00' })
    const kidLesson = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'all', startTime: '15:00' })
    await as(maya)('bookings.create', { sessionId: lesson.sessionIds[0] })
    await as(dana)('bookings.create', { sessionId: kidLesson.sessionIds[0], playerIds: [kid.id] })
    const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
    const threadOf = async (u: Actor) => (await db.query<{ id: string }>(`SELECT id FROM conversations WHERE kind = 'direct' AND direct_user_id = $1`, [u.userId]))[0].id
    const mayaThread = await threadOf(maya)
    await as(maya)('messages.send', { threadId: mayaThread, body: 'Hello coach' })
    await as(coach)('messages.send', { threadId: mayaThread, body: 'Hello Maya' })
    const coachView = (await as(coach)('messages.read', { threadId: mayaThread })).messages
    expect(coachView.find((m) => m.body === 'Hello Maya')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug } })
    expect(coachView.find((m) => m.body === 'Hello coach')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'person', playerId: maya.playerId } })
    const system = coachView.find((m) => m.kind === 'system')!
    expect(system).toMatchObject({ senderShownAs: null, senderProfile: null })
    const mayaView = (await as(maya)('messages.read', { threadId: mayaThread })).messages
    expect(mayaView.find((m) => m.body === 'Hello Maya')).toMatchObject({ senderShownAs: 'real', senderProfile: { type: 'provider', slug } })
    expect(mayaView.find((m) => m.body === 'Hello coach')).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    const danaThread = await threadOf(dana)
    await as(dana)('messages.send', { threadId: danaThread, body: 'Hi from the parent' })
    const parentOnCoach = (await as(coach)('messages.read', { threadId: danaThread })).messages.find((m) => m.body === 'Hi from the parent')!
    expect(parentOnCoach).toMatchObject({ senderShownAs: 'real', senderProfile: null })
    expect(JSON.stringify(parentOnCoach)).not.toContain(kid.id)
    const members = (await as(coach)('messages.members', { threadId: mayaThread })).members
    expect(members.map((m) => [m.label, m.shownAs])).toEqual([['Alex Rivera', 'real'], ['Maya Chen', 'real']])
  })
})
