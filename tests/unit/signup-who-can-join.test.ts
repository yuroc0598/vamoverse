import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { campFamily, campForm } from '../helpers/camp-form'

const place = vi.hoisted(() => ({ query: '' }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => '/e/evt_1', useSearchParams: () => new URLSearchParams(place.query) }))

const { SignupForm } = await import('@/app/(public)/e/[id]/signup-form')
type Member = ReturnType<typeof campFamily>
type Reason = NonNullable<Member['options'][number]['reason']>

const refused = (m: Member, reason: Reason, attendText: string, more: Partial<Member> = {}): Member => ({
  ...m, state: 'not_eligible', attend: 'hidden', attendText, options: m.options.map((o) => ({ ...o, eligible: false, reason, message: attendText })), ...more,
})
const adult = (more: Partial<Member> = {}): Member => ({ ...campFamily('Quinn Demo'), guardianUserId: null, birthDate: null, ...more })
const NO_LEVEL = 'Add a rating or level to this player’s profile first.'
const noLevel = refused(adult({ tier: null, needsRatingOrTier: true }), 'rating_or_tier_missing', NO_LEVEL)
const beginner = refused(adult(), 'level_below', 'You’re a Beginner; this one is for NTRP 3–5.')
const entered = refused(adult(), 'already_registered', 'Signed up', { state: 'signed_up', attend: 'signed_up', path: '/r/reg_1' })
const kid = campFamily('Leo Kim')
const kidTooOld = refused(kid, 'too_old', 'Leo is 15; this camp is for ages 8–14.')

function page(audience: 'adults' | 'juniors' | 'all', family: Member[], more: object = {}) {
  const html = renderToStaticMarkup(createElement(SignupForm, { ...campForm(family, {}), kind: 'match', audience, ...more }))
  const words = (part: string) => part.replace(/<[^>]+>/g, '|').replace(/&#x27;/g, '’').replace(/\|[|\s]*/g, '|').replace(/^\||\|$/g, '')
  return {
    text: words(html),
    links: [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, inside]) => `${words(inside!)} → ${href!.replace(/&amp;/g, '&')}`),
    off: [...html.matchAll(/<button[^>]*disabled=""[^>]*>(.*?)<\/button>/g)].map(([, inside]) => words(inside!)),
  }
}
const LEVEL = '/level?add=1&next=%2Fe%2Fevt_1'
const CHILD = '/settings/family?next=%2Fe%2Fevt_1#add'

describe('who can join, for somebody without children', () => {
  it('sends to the children only when it really takes no adults', () => {
    expect(page('juniors', []).text).toBe('This tournament is for kids. Add your child first, then sign up.|Add a child')
    expect(page('juniors', [], { kind: 'camp', ageMin: 8, ageMax: 14 }).text).toBe('This camp is for ages 8–14. Add your child first, then sign up.|Add a child')
    for (const audience of ['all', 'adults'] as const) for (const me of [noLevel, beginner, entered]) expect(page(audience, [me]).text).not.toMatch(/for kids|Add your child/)
  })
  it('offers to add the own level, and leads back afterwards', () => {
    const open = page('all', [noLevel])
    expect(open.text).toBe(`Quinn Demo|${NO_LEVEL}|Add your level|Add a child`)
    expect(open.links).toEqual([`${NO_LEVEL} → ${LEVEL}`, `Add your level → ${LEVEL}`, `Add a child → ${CHILD}`])
    expect(page('adults', [noLevel]).links).toEqual([`${NO_LEVEL} → ${LEVEL}`, `Add your level → ${LEVEL}`])
    place.query = 'partner=abc'
    expect(page('adults', [noLevel]).links[1]).toBe('Add your level → /level?add=1&next=%2Fe%2Fevt_1%3Fpartner%3Dabc')
    place.query = ''
  })
  it('says why a level does not fit, without a way that leads nowhere', () => {
    expect(page('all', [beginner])).toMatchObject({ text: 'Quinn Demo|You’re a Beginner; this one is for NTRP 3–5.|Register|Add a child', off: ['Register'], links: [`Add a child → ${CHILD}`] })
    expect(page('adults', [beginner])).toMatchObject({ text: 'Quinn Demo|You’re a Beginner; this one is for NTRP 3–5.|Register', off: ['Register'], links: [] })
  })
  it('shows somebody who is signed up only that', () => {
    expect(page('all', [entered])).toMatchObject({ text: 'Quinn Demo|Signed up|Register|Add a child', links: ['Signed up → /r/reg_1', `Add a child → ${CHILD}`] })
  })
})

describe('who can join, for a parent', () => {
  it('says why the child can not, and never sends for a level of the child', () => {
    expect(page('juniors', [kidTooOld], { kind: 'camp', ageMin: 8, ageMax: 14 })).toMatchObject({ text: 'Leo Kim|Leo is 15; this camp is for ages 8–14.|Register|Add a child', off: ['Register'] })
    expect(page('juniors', [refused(kid, 'rating_or_tier_missing', NO_LEVEL)]).links).toEqual([`Add a child → ${CHILD}`])
  })
  it('lets the parent add the own level beside a child who can join', () => {
    const both = page('all', [noLevel, kid])
    expect(both.text).toContain('Who’s playing')
    expect(both.links[0]).toBe(`${NO_LEVEL} → ${LEVEL}`)
    expect(both.links.filter((link) => link.includes('/level'))).toHaveLength(1)
  })
  it('asks for a child in the form only where children can join', () => {
    const own = adult()
    expect(page('all', [own]).text).toContain('Adding a child?')
    expect(page('adults', [own]).text).not.toContain('Adding a child?')
  })
})
