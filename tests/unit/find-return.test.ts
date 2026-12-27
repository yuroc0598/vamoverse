import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { cameFromFind, cardHref, FIND_ORIGIN, playerHref, type FindCard } from '@/lib/find-r4'

describe('Find marks only its session rows and provider players as coming from Find', () => {
  it('appends the one fixed marker to session cards and provider players and leaves events, adult players and unsafe ids alone', () => {
    expect(FIND_ORIGIN).toBe('/find')
    const at = (id: string) => ({ target: { kind: 'session', id }, startsAt: new Date('2026-12-16T18:00:00-08:00'), timezone: 'America/Los_Angeles', link: '' }) as Pick<FindCard, 'target' | 'startsAt' | 'timezone' | 'link'>
    expect(cardHref(at('ses_abc123'))).toBe('/s/ses_abc123?date=2026-12-16&from=%2Ffind')
    expect(cardHref({ target: { kind: 'event', id: 'evt_abc123' }, startsAt: new Date(0), timezone: 'America/Los_Angeles', link: '' })).toBe('/e/evt_abc123')
    for (const id of ['../admin', 'a b', '', 'a'.repeat(81), 'x?from=/money', 'x/y']) expect(cardHref(at(id)), id).toBeNull()
    expect(playerHref({ target: { kind: 'provider', slug: 'alex-coach', userId: null, href: '/p/alex-coach' } } as never)).toBe('/p/alex-coach?from=%2Ffind')
    expect(playerHref({ target: { kind: 'adult', slug: null, userId: 'usr_abc123', href: '/players/usr_abc123' } } as never)).toBe('/players/usr_abc123')
  })

  it('accepts exactly /find as the origin and nothing else', () => {
    expect(cameFromFind('/find')).toBe(true)
    for (const bad of [undefined, null, '', '/find?x=1', '/find/', '/findx', '/Find', 'find', ' /find', '/find ', '//find', '//evil.example', 'https://evil.example/find', '/calendar', '/money', '/sessions/ses_1', ['/find'], ['/find', '/find'], ['/find', '/money'], 5, {}]) expect(cameFromFind(bad), String(JSON.stringify(bad))).toBe(false)
  })

  it('reads the marker only on the public session page, through the existing component, and leaves every other control alone', () => {
    const page = readFileSync('src/app/(public)/s/[id]/page.tsx', 'utf8')
    expect(page).toContain('from?: string | string[]')
    expect(page).toContain("const back = backTo(typeof query.from === 'string' ? query.from : undefined, { href: FIND_ORIGIN, label: ME_TABS_COPY.find })")
    expect(page.match(/<BackLink /g)).toHaveLength(1)
    const marker = page.indexOf('backTo(typeof query.from')
    expect(marker).toBeGreaterThan(-1)
    expect(page.indexOf('<BackLink href={back.href} label={back.label} round />', marker)).toBeGreaterThan(marker)
    expect(page).toContain('<Link href={withFrom(`/p/${session.providerSlug}`, `/s/${session.id}`)}')
    expect(page).toContain('<BookingSheetOpener title={session.title} ask={askProps}')
    const sheet = readFileSync('src/app/(public)/s/[id]/booking-sheet.tsx', 'utf8')
    expect(sheet).toContain('<ClassBooking {...booking} />')
    expect(page).toContain('withFrom(bookingPath(b.id), `/s/${session.id}`)')
    expect(page).toContain("from: typeof query.from === 'string' ? query.from : undefined")
    expect(page).not.toMatch(/safeFrom|router\./)
    expect(page).toContain("kept.set('from', query.from)")
    const back = readFileSync('src/lib/back.ts', 'utf8')
    expect(back).toContain('[/^\\/find(\\/|$)/, ME_TABS_COPY.find],')
    const parts = readFileSync('src/components/find/find-parts.tsx', 'utf8')
    expect(parts).toContain('onClick={onLeave}')
    expect(parts.match(/cardHref\(card, forPlayerId\)/g)).toHaveLength(1)
    const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
    expect(screen).toContain('restoreSnapshot(peekFind(boundary), { signedIn })')
  })
})
