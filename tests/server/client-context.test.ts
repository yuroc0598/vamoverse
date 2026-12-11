import { beforeEach, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import type { OfferingKind } from '@/lib/format'
import { getCommand } from '@/server/commands/run'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { ADULT_VISIBLE_WHERE } from '@/server/modules/discovery/players'
import { resetDb } from '../helpers/db'
import { inviteCode, joinedJunior, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

type Coach = Awaited<ReturnType<typeof makeProvider>>
type Person = Awaited<ReturnType<typeof makeUser>>

const ctx = (who: Actor, userId: string) => as(who)('players.clientContext', { userId }) as Promise<{ client: { playerId: string; prepaid: { title: string; rows: { id: string; label: string }[] } | null } | null }>
const profile = (who: Actor, userId: string) => as(who)('players.profile', { userId })
const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.code}:${e.message}`)

async function join(coach: Coach, name: string): Promise<Person> {
  const who = await makeUser(name)
  await as(who)('clients.join', { code: await inviteCode(coach) })
  return who
}

async function sold(coach: Coach, holder: { userId: string }, kinds: OfferingKind[], duration: number | null, opts: { total?: number; used?: number } = {}) {
  const packageId = newId('pkg')
  const total = opts.total ?? 10
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes, active) VALUES ($1, $2, 'Fixture pack', $3, 8000, $4, $5, true)`, [packageId, coach.providerId, total, kinds, duration])
  await db.query(`INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')`, [newId('pkp'), packageId, coach.providerId, holder.userId, kinds, total, duration, opts.used ?? 0])
}

async function world() {
  const alex = await makeProvider('Alex Rivera', { hitting: true })
  await verifySafety(alex)
  const olivia = await makeProvider('Olivia Other')
  await verifySafety(olivia)
  const maya = await join(alex, 'Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(olivia) })
  await sold(alex, maya, ['private'], 60, { total: 10, used: 4 })
  await sold(olivia, maya, ['group'], null, { total: 5 })
  const pat = await join(alex, 'Pat Plain')
  const eve = await makeUser('Eve Stranger')
  return { alex, olivia, maya, pat, eve }
}

async function spy<T>(run: () => Promise<T>): Promise<{ result: T; sql: string[] }> {
  const original = Client.prototype.query as unknown as (...args: unknown[]) => unknown
  const sql: string[] = []
  Client.prototype.query = function (this: Client, ...args: unknown[]) {
    sql.push(typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? '')
    return original.apply(this, args)
  } as never
  try {
    return { result: await run(), sql }
  } finally {
    Client.prototype.query = original as never
  }
}

const touchesPurchases = (sql: string[]) => sql.some((q) => /package_purchases/.test(q))

describe('players.clientContext: what it returns', () => {
  it('answers exactly { client: { playerId, prepaid } } for an active adult client, and prepaid is the clients.get value', async () => {
    const w = await world()
    const answer = await ctx(w.alex, w.maya.userId)
    expect(Object.keys(answer)).toEqual(['client'])
    expect(Object.keys(answer.client!).sort()).toEqual(['playerId', 'prepaid'])
    expect(answer.client!.playerId).toBe(w.maya.playerId)
    const page = await as(w.alex)('clients.get', { playerId: w.maya.playerId })
    expect(JSON.stringify(answer.client!.prepaid)).toBe(JSON.stringify(page.prepaid))
    expect(answer.client!.prepaid!.rows).toHaveLength(1)
    expect(answer.client!.prepaid!.rows[0]).toMatchObject({ label: 'Private lessons · 60 min', left: 6, of: 10, text: '6 of 10 left' })
  })

  it('keeps the prepaid key as null when the client has nothing usable', async () => {
    const w = await world()
    const answer = await ctx(w.alex, w.pat.userId)
    expect(answer).toEqual({ client: { playerId: w.pat.playerId, prepaid: null } })
  })

  it('shows each coach only their own pack for the same client, and a coach who does not coach them gets null', async () => {
    const w = await world()
    const forOlivia = await ctx(w.olivia, w.maya.userId)
    expect(forOlivia.client!.prepaid!.rows).toHaveLength(1)
    expect(forOlivia.client!.prepaid!.rows[0]).toMatchObject({ left: 5, of: 5 })
    const forAlex = await ctx(w.alex, w.maya.userId)
    expect(forAlex.client!.prepaid!.rows[0]).toMatchObject({ left: 6, of: 10 })
    expect(JSON.stringify(forAlex)).not.toContain('Group')
    expect(await ctx(w.olivia, w.pat.userId)).toEqual({ client: null })
  })
})

describe('players.clientContext: fails closed for everyone who is not an active adult client', () => {
  it('a visible non-client and an archived client are null and never touch purchases', async () => {
    const w = await world()
    const seen = await spy(async () => [await ctx(w.alex, w.eve.userId)])
    expect(seen.result).toEqual([{ client: null }])
    expect(touchesPurchases(seen.sql)).toBe(false)
    await as(w.alex)('clients.remove', { playerId: w.pat.playerId })
    const archived = await spy(() => ctx(w.alex, w.pat.userId))
    expect(archived.result).toEqual({ client: null })
    expect(touchesPurchases(archived.sql)).toBe(false)
  })

  it('a guardian whose clients are children is null, touches no purchases, and leaks no child id or name', async () => {
    const w = await world()
    const { dave, leo } = await joinedJunior(w.alex)
    await sold(w.alex, dave, ['private'], 60)
    const seen = await spy(() => ctx(w.alex, dave.userId))
    expect(seen.result).toEqual({ client: null })
    expect(touchesPurchases(seen.sql)).toBe(false)
    const text = JSON.stringify(seen.result)
    expect(text).not.toContain(leo.id)
    expect(text).not.toContain('Leo')
  })

  it('an adult who is both a client and a guardian of client children gets only their own row', async () => {
    const w = await world()
    const kid = (await as(w.maya)('family.addJunior', { displayName: 'Mia Chen', birthDate: `${new Date().getUTCFullYear() - 10}-05-05`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(w.maya)('clients.join', { code: await inviteCode(w.alex), playerId: kid.id })
    const answer = await ctx(w.alex, w.maya.userId)
    expect(answer.client!.playerId).toBe(w.maya.playerId)
    expect(JSON.stringify(answer)).not.toContain(kid.id)
    expect(JSON.stringify(answer)).not.toContain('Mia')
  })
})

describe('players.clientContext: who can see whom is exactly the profile’s rule', () => {
  async function refusals(w: Awaited<ReturnType<typeof world>>) {
    const hank = await makeProvider('Hank Hitter', { coaching: false, hitting: true })
    await as(hank)('account.setLevel', { playsTennis: true, level: { ntrp: '4.0' } })
    await as(hank)('clients.join', { code: await inviteCode(w.alex) })
    const causes: [string, () => Promise<unknown>, string][] = [
      ['the coach blocked the person as a person', () => db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.alex.userId, w.maya.userId]), w.maya.userId],
      ['the person blocked the coach as a person', () => db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.pat.userId, w.alex.userId]), w.pat.userId],
      ['the coach blocked the person as a business', () => db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.alex.providerId, w.maya.userId]), w.maya.userId],
      ['a provider person blocked the coach as a business', () => db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [hank.providerId, w.alex.userId]), hank.userId],
      ['the person hid themselves from Find', () => db.query(`UPDATE users SET find_visibility = 'none' WHERE id = $1`, [w.pat.userId]), w.pat.userId],
      ['the person only shows to connections and is not connected', () => db.query(`UPDATE users SET find_visibility = 'connections' WHERE id = $1`, [w.eve.userId]), w.eve.userId],
      ['the person deleted the account', () => db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.pat.userId]), w.pat.userId],
      ['the person is not onboarded', () => db.query(`UPDATE users SET onboarded_at = NULL WHERE id = $1`, [w.pat.userId]), w.pat.userId],
      ['the person is not a confirmed adult', () => db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [w.pat.userId]), w.pat.userId],
    ]
    return causes
  }

  it('is the same 404 as players.profile for every reason the person cannot be seen, and never touches purchases', async () => {
    const w = await world()
    for (const [label, apply, target] of await refusals(w)) {
      await apply()
      const seen = await spy(() => reason(ctx(w.alex, target)))
      const viaProfile = await reason(profile(w.alex, target))
      expect(viaProfile, label).toMatch(/^404:not_found:Person not found/)
      expect(seen.result, label).toBe(viaProfile)
      expect(touchesPurchases(seen.sql), label).toBe(false)
      await db.query(`DELETE FROM user_blocks`)
      await db.query(`DELETE FROM provider_blocks`)
      await db.query(`UPDATE users SET find_visibility = 'everyone', deleted_at = NULL, onboarded_at = COALESCE(onboarded_at, now()), adult_confirmed_at = COALESCE(adult_confirmed_at, now())`)
    }
  })

  it('a connection makes a connections-only person visible, a connected client keeps their context, and the coach opening themselves is the same 404', async () => {
    const w = await world()
    await db.query(`UPDATE users SET find_visibility = 'connections' WHERE id = ANY($1::text[])`, [[w.eve.userId, w.pat.userId]])
    expect(await reason(ctx(w.alex, w.eve.userId))).toMatch(/^404:/)
    expect((await ctx(w.alex, w.pat.userId)).client!.playerId).toBe(w.pat.playerId)
    const [a, b] = [w.alex.userId, w.eve.userId].sort()
    await db.query(`INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'request')`, [a, b])
    expect(await ctx(w.alex, w.eve.userId)).toEqual({ client: null })
    expect(await reason(ctx(w.alex, w.alex.userId))).toBe(await reason(profile(w.alex, w.alex.userId)))
  })

  it('refuses a caller who is not a provider with the usual 403, and a signed-out caller with the usual 401', async () => {
    const w = await world()
    expect(await reason(ctx(w.maya, w.pat.userId))).toMatch(/^403:/)
    expect(await reason(ctx(w.eve, w.maya.userId))).toMatch(/^403:/)
    expect(await reason(as(null)('players.clientContext', { userId: w.maya.userId }))).toMatch(/^401:/)
  })
})

describe('players.clientContext: the shared predicate, the limit and the untouched profile', () => {
  it('uses the exact predicate players.profile uses, and players.profile still answers its display fields only', async () => {
    const w = await world()
    const profileSeen = await spy(() => profile(w.alex, w.maya.userId))
    const profileSql = profileSeen.sql.find((q) => q.includes('u.about_me'))!
    expect(profileSql).toContain(`WHERE ${ADULT_VISIBLE_WHERE}`)
    const contextSeen = await spy(() => ctx(w.alex, w.maya.userId))
    expect(contextSeen.sql.some((q) => q.includes(ADULT_VISIBLE_WHERE))).toBe(true)
    expect(Object.keys(profileSeen.result).sort()).toEqual(['aboutMe', 'blocked', 'city', 'connection', 'name', 'photoUrl', 'ratingText', 'role', 'roleLabel', 'target', 'userId', 'username'])
    expect(JSON.stringify(profileSeen.result)).not.toContain(w.maya.playerId)
  })

  it('allows 120 reads a minute on its own counter, refuses the 121st, and leaves the profile counter alone', async () => {
    const w = await world()
    for (let i = 0; i < 120; i += 1) await ctx(w.alex, w.pat.userId)
    expect(await reason(ctx(w.alex, w.pat.userId))).toMatch(/^429:/)
    expect((await profile(w.alex, w.pat.userId)).userId).toBe(w.pat.userId)
  }, 120_000)

  it('is registered as a provider-only read that the assistant cannot call', () => {
    const def = getCommand('players.clientContext')!
    expect(def).toMatchObject({ access: 'provider', mutates: false, assistant: false })
    expect(getCommand('players.profile')).toMatchObject({ access: 'user', mutates: false })
  })
})
