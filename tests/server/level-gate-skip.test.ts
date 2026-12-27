import { beforeEach, expect, it, vi } from 'vitest'
import type { SessionAccount } from '@/api/types.gen'

const request = vi.hoisted(() => ({ pathname: '/today' }))
vi.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name === 'x-pathname' ? request.pathname : null) }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { target: to }) },
}))
const session = vi.hoisted(() => ({ actor: null as SessionAccount | null }))
vi.mock('@/web/session', () => ({
  currentActor: async () => session.actor,
}))

const { appFrameApplies, currentVisitor, levelGateApplies, requireOnboarded } = await import('@/web/guards')

function actor(over: Partial<SessionAccount> = {}): SessionAccount {
  return { onboarded: true, needsRatingOrTier: true, setupOpen: true, phoneVerified: true, next: 'done', ...over } as SessionAccount
}

beforeEach(() => {
  request.pathname = '/today'
  session.actor = null
})

async function targetOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run()
    return null
  } catch (error) {
    return (error as { target?: string }).target ?? null
  }
}

it('lets setup-open players without a level onto the ordinary tabs', async () => {
  session.actor = actor()
  for (const path of ['/today', '/calendar', '/messages', '/find', '/me']) {
    request.pathname = path
    await expect(requireOnboarded()).resolves.toBe(session.actor)
  }
})

it('lets setup-open visitors onto ordinary public pages', async () => {
  session.actor = actor()
  for (const path of ['/find', '/p/alex']) {
    request.pathname = path
    await expect(currentVisitor()).resolves.toBe(session.actor)
  }
})

it('still asks on class and booking links while the setup is open, twice', async () => {
  session.actor = actor()
  for (const path of ['/s/abc123', '/series/def456', '/b/ghi789?t=tok', '/p/alex-rivera/book']) {
    request.pathname = path
    expect(await targetOf(requireOnboarded)).toBe(`/level?next=${encodeURIComponent(path)}`)
    expect(await targetOf(() => currentVisitor())).toBe(`/level?next=${encodeURIComponent(path)}`)
  }
})

it('does not ask on a coach page itself while the setup is open', async () => {
  session.actor = actor()
  request.pathname = '/p/alex-rivera'
  await expect(currentVisitor()).resolves.toBe(session.actor)
})

it('asks as before once the setup is closed, or the answer has no flag', async () => {
  for (const setupOpen of [false, undefined]) {
    session.actor = actor({ setupOpen })
    request.pathname = '/calendar'
    expect(await targetOf(requireOnboarded)).toBe('/level?next=%2Fcalendar')
  }
})

it('never asks a player who has a level', async () => {
  session.actor = actor({ needsRatingOrTier: false, setupOpen: false })
  for (const path of ['/calendar', '/s/abc123']) {
    request.pathname = path
    await expect(requireOnboarded()).resolves.toBe(session.actor)
  }
})

it('pins the rule itself', () => {
  expect(levelGateApplies(false, true, '/s/x')).toBe(false)
  expect(levelGateApplies(true, true, '/calendar')).toBe(false)
  expect(levelGateApplies(true, true, '/s/x')).toBe(true)
  expect(levelGateApplies(true, true, '/series/x')).toBe(true)
  expect(levelGateApplies(true, true, '/b/x')).toBe(true)
  expect(levelGateApplies(true, true, '/p/alex/book')).toBe(true)
  expect(levelGateApplies(true, true, '/p/alex')).toBe(false)
  expect(levelGateApplies(true, false, '/calendar')).toBe(true)
  expect(levelGateApplies(true, undefined, '/calendar')).toBe(true)
})

it('gives the app frame to setup-open players without a level, and nobody else new', () => {
  expect(appFrameApplies(null)).toBe(false)
  expect(appFrameApplies(actor({ onboarded: false }))).toBe(false)
  expect(appFrameApplies(actor())).toBe(true)
  expect(appFrameApplies(actor({ setupOpen: false }))).toBe(false)
  expect(appFrameApplies(actor({ setupOpen: undefined }))).toBe(false)
  expect(appFrameApplies(actor({ needsRatingOrTier: false, setupOpen: false }))).toBe(true)
  expect(appFrameApplies(actor({ phoneVerified: false }))).toBe(false)
  expect(appFrameApplies(actor({ next: 'setPassword' }))).toBe(false)
})
