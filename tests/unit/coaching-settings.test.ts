import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { APP_ROUTES, WEB_ONLY_PAGES, matchAppRoute } from '@/lib/app-routes'

const settings = readFileSync('src/app/(app)/settings/page.tsx', 'utf8')
const courts = readFileSync('src/app/(app)/settings/coaching/courts/page.tsx', 'utf8')
const rename = readFileSync('src/app/(app)/settings/coaching/courts/[id]/rename/page.tsx', 'utf8')
const renameForm = readFileSync('src/app/(app)/settings/coaching/courts/[id]/rename/rename-form.tsx', 'utf8')
const gap = readFileSync('src/app/(app)/settings/coaching/gap/page.tsx', 'utf8')

describe('Settings → Coaching (web)', () => {
  it('shows a coach-only Coaching section between Account and General', () => {
    expect(settings).toContain('ME_COPY.coaching')
    expect(settings).toContain("href: '/settings/coaching/courts'")
    expect(settings).toContain("href: '/settings/coaching/gap'")
    expect(settings).toContain("href: '/me/cancel-rules'")
    const account = settings.indexOf("s.key === 'account'")
    const coaching = settings.indexOf('key="coaching"')
    const general = settings.indexOf("s.key !== 'account'")
    expect(account).toBeGreaterThan(-1)
    expect(coaching).toBeGreaterThan(account)
    expect(general).toBeGreaterThan(coaching)
    expect(settings).toContain('actor.providerId')
  })

  it('serves Home courts, rename, and Time between lessons to providers reusing the existing components', () => {
    for (const page of [courts, rename, gap]) expect(page).toContain('await requireProviderPage()')
    expect(courts).toContain('<CourtsManager courts={courts} />')
    expect(courts).toContain("runAs(actor)('courts.list', {})")
    expect(courts).toContain('These show first when you create a lesson or make time available.')
    expect(rename).toContain('Rename court')
    expect(renameForm).toContain("useCommand('courts.save'")
    expect(renameForm).toContain('Court name')
    expect(gap).toContain('<GapChoice key={boundary ?? ')
    expect(gap).toContain('Time you keep free between back-to-back lessons.')
  })

  it('routes the Coaching pages natively, including rename by court id', () => {
    expect(APP_ROUTES.find((r) => r.pattern === '/settings/coaching/courts')?.screen).toBe('coachingCourts')
    expect(APP_ROUTES.find((r) => r.pattern === '/settings/coaching/gap')?.screen).toBe('coachingGap')
    expect(APP_ROUTES.find((r) => r.pattern === '/settings/coaching/courts/:id/rename')?.screen).toBe('renameCourt')
    expect(WEB_ONLY_PAGES).not.toContain('/settings/coaching/courts/:id/rename')
    expect(matchAppRoute('/settings/coaching/courts')?.route.screen).toBe('coachingCourts')
    expect(matchAppRoute('/settings/coaching/gap')?.route.screen).toBe('coachingGap')
    expect(matchAppRoute('/settings/coaching/courts/crt_1/rename')).toMatchObject({ route: { screen: 'renameCourt' }, params: { id: 'crt_1' } })
  })
})
