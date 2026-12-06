import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { familyBackLabel, familyBackTarget, FAMILY_RETURN_PROFILE } from '@/lib/family-hub'
import { LEGAL_HUB, legalDocumentHref, legalReturnHref } from '@/lib/legal-return'

const labels = { profile: 'Profile', family: 'Family' }
const add = { kind: 'add' } as const
const index = { kind: 'index' } as const
const child = { kind: 'child', id: 'ply_a' } as const

describe('the Add junior Back names its actual destination', () => {
  it('says Profile only when the control really goes to Profile, and Family everywhere else', () => {
    expect(familyBackLabel({ view: add, pushed: false, directAdd: true, returnTo: FAMILY_RETURN_PROFILE }, labels)).toBe('Profile')
    for (const input of [
      { view: add, pushed: true, directAdd: false, returnTo: FAMILY_RETURN_PROFILE },
      { view: add, pushed: false, directAdd: false, returnTo: FAMILY_RETURN_PROFILE },
      { view: add, pushed: false, directAdd: true, returnTo: null },
      { view: add, pushed: true, directAdd: true, returnTo: null },
      { view: child, pushed: false, directAdd: true, returnTo: FAMILY_RETURN_PROFILE },
      { view: child, pushed: true, directAdd: false, returnTo: FAMILY_RETURN_PROFILE },
      { view: index, pushed: false, directAdd: true, returnTo: FAMILY_RETURN_PROFILE },
    ]) expect(familyBackLabel(input, labels), JSON.stringify(input)).toBe('Family')
  })

  it('always agrees with where the control actually goes', () => {
    for (const view of [add, child, index]) for (const pushed of [true, false]) for (const directAdd of [true, false]) for (const returnTo of [null, FAMILY_RETURN_PROFILE]) {
      const input = { view, pushed, directAdd, returnTo }
      const target = familyBackTarget(input)
      expect(familyBackLabel(input, labels) === 'Profile', JSON.stringify(input)).toBe(target.kind === 'route' && target.href === FAMILY_RETURN_PROFILE)
    }
  })

  it('names the control from the helper through render state, keeps the chevron-only layout and leaves the Family list and kid details alone', () => {
    const hub = readFileSync('src/app/(app)/settings/family/family-hub.tsx', 'utf8')
    expect(hub).toContain('const backLabel = familyBackLabel({ view, pushed: origin.pushed, directAdd: origin.directAdd, returnTo }, { profile: SETTINGS_PAGE_COPY.profile, family: ME_COPY.family })')
    expect(hub).toContain('<button type="button" aria-label={backLabel} data-log="family.back" onClick={close} className={BACK}><ChevronLeft className="h-6 w-6" aria-hidden /></button>')
    expect(hub).toContain('<SubHeader href="/me" back={ME_TABS_COPY.me} title={ME_COPY.family} />')
    expect(hub).not.toContain('aria-label={ME_COPY.family}')
    expect(hub.match(/familyBackTarget\(/g)).toHaveLength(1)
    expect(hub).toContain('setOrigin({ pushed: pushed.current, directAdd: directAdd.current })')
    expect(hub).toContain('setOrigin({ pushed: true, directAdd: false })')
    expect(hub).toContain("setOrigin({ pushed: false, directAdd: false }); setChosen({ kind: 'index' })")
    expect(hub).not.toMatch(/familyBackLabel\([^)]*\.current/)
    const lib = readFileSync('src/lib/family-hub.ts', 'utf8')
    expect(lib).toContain("export const FAMILY_RETURN_PROFILE = '/settings/profile'")
    expect(lib).toContain("export function familyReturnTarget(from: unknown): string | null {\n  return from === 'profile' ? FAMILY_RETURN_PROFILE : null\n}")
  })
})

describe('Help and the legal documents return where the person came from', () => {
  it('labels the Help return Settings, the screen it actually opens', () => {
    const help = readFileSync('src/app/(app)/help/page.tsx', 'utf8')
    expect(help).toContain('<BackLink href="/settings" label={SETTINGS_PAGE_COPY.title} />')
    expect(help).not.toContain('ME_TABS_COPY')
    expect(readFileSync('src/lib/format.ts', 'utf8')).toContain("export const SETTINGS_PAGE_COPY = {\n  title: 'Settings',")
  })

  it('builds the document links and accepts only the fixed Settings marker', () => {
    expect(legalDocumentHref('/terms')).toBe('/terms?from=settings')
    expect(legalDocumentHref('/privacy')).toBe('/privacy?from=settings')
    expect(LEGAL_HUB).toBe('/settings/legal')
    expect(legalReturnHref('settings')).toBe('/settings/legal')
    for (const bad of [undefined, '', 'Settings', '/settings/legal', 'https://evil.example/x', '//evil.example', ['settings'], 'settings ', 'profile', null, 5]) expect(legalReturnHref(bad), String(bad)).toBeNull()
  })

  it('shows the return above unchanged Terms and Privacy articles, only through the shared component', () => {
    for (const [file, article] of [['terms', '<article className="prose prose-sm max-w-none space-y-4 text-sm">'], ['privacy', '<article className="max-w-none space-y-4 text-sm">']] as const) {
      const page = readFileSync(`src/app/(public)/${file}/page.tsx`, 'utf8')
      expect(page).toContain("import { LegalReturn } from '@/components/legal-return'")
      expect(page).toContain('searchParams: Promise<{ from?: string | string[] }>')
      expect(page).toContain('<div className="space-y-3">\n    <LegalReturn from={from} />\n    ' + article)
      expect(page.match(/<LegalReturn /g)).toHaveLength(1)
      expect(page).not.toMatch(/redirect|notFound|requireOnboarded|currentActor/)
    }
    const component = readFileSync('src/components/legal-return.tsx', 'utf8')
    expect(component).toContain('<BackLink href={href} label={SETTINGS_PAGE_COPY.termsPrivacy} />')
    expect(component).toContain("actor && actor.onboarded && !actor.needsRatingOrTier && actor.phoneVerified && actor.next === 'done'")
    expect(readFileSync('src/app/(public)/layout.tsx', 'utf8')).toContain("actor && actor.onboarded && !actor.needsRatingOrTier && actor.phoneVerified && actor.next === 'done'")
  })
})
