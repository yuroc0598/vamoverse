import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeUser, verifyMobile } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function visible(who: Actor) {
  await as(who)('account.update', { findVisibility: 'everyone' })
}

async function world() {
  const coach = await makeProvider('Coach Al')
  await visible(coach)
  const student = await makeUser('Sam Student')
  await visible(student)
  await verifyMobile(student, '+15105550199')
  await as(student)('clients.join', { code: await inviteCode(coach) })
  const other = await makeUser('Rae Other')
  await visible(other)
  await verifyMobile(other, '+14155550100')
  return { coach, student, other }
}

describe('players.search: unified picker (isStudent + phone contains)', () => {
  it('flags isStudent for the coach’s active student and nobody else', async () => {
    const w = await world()
    const got = await as(w.coach)('players.search', { query: '' })
    const byName = new Map(got.results.map((r) => [r.name, r]))
    expect(byName.get('Sam Student')).toMatchObject({ isStudent: true })
    expect(byName.get('Rae Other')).toMatchObject({ isStudent: false })
  })

  it('reports isStudent false for a viewer who is not a coach', async () => {
    const w = await world()
    const got = await as(w.other)('players.search', { query: 'Sam' })
    expect(got.results.map((r) => r.name)).toContain('Sam Student')
    for (const r of got.results) expect(r).toMatchObject({ isStudent: false })
  })

  it('matches a phone prefix anywhere in the number and still matches names', async () => {
    const w = await world()
    expect((await as(w.coach)('players.search', { query: '5550199' })).results.map((r) => r.name)).toContain('Sam Student')
    expect((await as(w.coach)('players.search', { query: 'Sam' })).results.map((r) => r.name)).toContain('Sam Student')
    expect((await as(w.coach)('players.search', { query: '5105550199' })).results.map((r) => r.name)).toContain('Sam Student')
  })

  it('keeps the exact-phone reply and verified-only exact match', async () => {
    const w = await world()
    const full = await as(w.coach)('players.search', { query: '+15105550199' })
    expect(full.phone).toBe('+15105550199')
    expect(full.results.map((r) => r.name)).toContain('Sam Student')
  })

  it('stops flagging a removed student', async () => {
    const w = await world()
    await as(w.coach)('clients.remove', { playerId: w.student.playerId })
    const got = await as(w.coach)('players.search', { query: 'Sam' })
    expect(got.results.map((r) => r.name)).toContain('Sam Student')
    expect(got.results.find((r) => r.name === 'Sam Student')).toMatchObject({ isStudent: false })
  })
})
