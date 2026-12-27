import { readFileSync } from 'fs'
import { createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PlayerRows } from '@/components/find/find-parts'
import { FIND_ORIGIN, playerHref } from '@/lib/find-r4'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const { default: ProviderPublicPage } = await import('@/app/(public)/p/[slug]/page')

const page = async (from?: string) => {
  const el = (await ProviderPublicPage({ params: Promise.resolve({ slug: 'alex-rivera' }), searchParams: Promise.resolve(from === undefined ? {} : { from }) })) as ReactElement<{ slug: string; invite: string | null; from: string | null }>
  expect(isValidElement(el)).toBe(true)
  return el
}

const provider = (slug: string, href = `/p/${slug}`) => ({
  name: 'Alex Rivera', userId: 'usr_alex', username: 'alexrivera', photoUrl: null, roleLabel: 'Coach', ratingText: null, city: 'Fremont',
  target: { kind: 'provider', slug, userId: null, href },
}) as never
const adult = {
  name: 'Maya Chen', userId: 'usr_maya', username: 'mayachen', photoUrl: null, roleLabel: 'Player', ratingText: null, city: 'Fremont',
  target: { kind: 'adult', slug: null, userId: 'usr_maya', href: '/players/usr_maya' },
} as never

describe('a coach or paid hitter opened from Find Players returns to Find', () => {
  it('a validated provider result carries exactly the fixed Find origin and nothing else', () => {
    expect(playerHref(provider('alex-rivera') as { target: never })).toBe(`/p/alex-rivera?from=${encodeURIComponent(FIND_ORIGIN)}`)
    expect(playerHref(provider('alex-rivera') as { target: never })).toBe('/p/alex-rivera?from=%2Ffind')
  })

  it('the row link is that address; an adult result and an unchecked provider result are as before', () => {
    const rows = renderToStaticMarkup(createElement(PlayerRows, { players: [provider('alex-rivera'), adult, provider('../x'), provider('alex-rivera', '/people/ply_1')] }))
    expect([...rows.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/p/alex-rivera?from=%2Ffind', '/players/usr_maya'])
    expect(rows).not.toContain('usr_alex')
  })

  it('the provider page shows one visible Find return for that address, linking to the plain Find page', async () => {
    const el = await page('/find')
    expect(el.props).toEqual({ slug: 'alex-rivera', invite: null, from: '/find', forParam: null, packParam: null, paymentParam: null })
    const view = readFileSync('src/app/(public)/p/[slug]/provider-view.tsx', 'utf8')
    expect(view).toContain("backTo(safeFrom(from), { href: '/find'")
    expect(view).toContain('data-log="coachPage.back"')
    expect(view).not.toMatch(/\/find\?/)
  })

  it('a direct visit to the provider page returns to Find by default, and the profile itself is the same either way', async () => {
    const direct = await page()
    expect(direct.props).toEqual({ slug: 'alex-rivera', invite: null, from: null, forParam: null, packParam: null, paymentParam: null })
    const fromFind = await page('/find')
    expect(fromFind.type).toBe(direct.type)
  })

  it('source: Find still holds its snapshot on the tap and the row reads its address only from the checked target', () => {
    const parts = readFileSync('src/components/find/find-parts.tsx', 'utf8')
    expect(parts.match(/onClick=\{onLeave\}/g)).toHaveLength(2)
    expect(parts).toContain('const href = playerHref(p)')
    const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
    expect(screen).toContain('<PlayerRows players={d.results} onLeave={leave} />')
  })
})
