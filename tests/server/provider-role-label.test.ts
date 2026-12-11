import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const settingsOf = (coach: Actor) => as(coach)('provider.settings', {})
const pageOf = (viewer: Actor, slug: string) => as(viewer)('find.page', { slug })

describe('provider roleLabel (frame 177)', () => {
  it('validates: trims, caps at 40 chars, blanks become null', async () => {
    const coach = await makeProvider('Alex Coach')
    await expect(as(coach)('provider.update', { roleLabel: 'x'.repeat(41) })).rejects.toThrow()
    await as(coach)('provider.update', { roleLabel: '  Topspin Doctor  ' })
    expect((await settingsOf(coach)).roleLabel).toBe('Topspin Doctor')
    await as(coach)('provider.update', { roleLabel: '   ' })
    expect((await settingsOf(coach)).roleLabel).toBeNull()
  })

  it('stores raw in settings and resolves the display on the public page', async () => {
    const viewer = await makeUser('Vera Viewer')
    const coach = await makeProvider('Alex Coach')
    expect((await settingsOf(coach)).roleLabel).toBeNull()
    expect((await pageOf(viewer, 'alex-coach')).provider.roleLabel).toBe('Coach')
    await as(coach)('provider.update', { roleLabel: 'Topspin Doctor' })
    expect((await settingsOf(coach)).roleLabel).toBe('Topspin Doctor')
    expect((await pageOf(viewer, 'alex-coach')).provider.roleLabel).toBe('Topspin Doctor')
  })

  it('defaults the display per offers combination', async () => {
    const viewer = await makeUser('Vera Viewer')
    const both = await makeProvider('Both Coach', { coaching: true, hitting: true })
    const bothSlug = (await as(both)('provider.update', {})).slug
    expect((await pageOf(viewer, bothSlug)).provider.roleLabel).toBe('Coach · Paid hitting')
    const hitter = await makeProvider('Hal Hitter', { coaching: false, hitting: true })
    const hitterSlug = (await as(hitter)('provider.update', {})).slug
    expect((await pageOf(viewer, hitterSlug)).provider.roleLabel).toBe('Paid hitting')
  })

  it('cannot change capabilities: offers, listing and plan are untouched', async () => {
    const viewer = await makeUser('Vera Viewer')
    const coach = await makeProvider('Alex Coach')
    const before = await settingsOf(coach)
    await as(coach)('provider.update', { roleLabel: 'Totally Not A Coach' })
    const after = await settingsOf(coach)
    expect(after.roleLabel).toBe('Totally Not A Coach')
    expect({ offersCoaching: after.offersCoaching, offersHitting: after.offersHitting, listed: after.listed, plan: after.plan }).toEqual({
      offersCoaching: before.offersCoaching, offersHitting: before.offersHitting, listed: before.listed, plan: before.plan,
    })
    expect((await pageOf(viewer, after.slug)).provider.roleLabel).toBe('Totally Not A Coach')
  })
})
