import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { appVersionFooter } from '@/lib/app-version'

const page = readFileSync('src/app/(app)/settings/page.tsx', 'utf8')
const lib = readFileSync('src/lib/app-version.ts', 'utf8')

describe('web Settings footer (build 9)', () => {
  it('renders the version footer at the bottom of Settings, small secondary centered and selectable', () => {
    expect(page).toContain("import { appVersionFooter } from '@/lib/app-version'")
    expect(page).toContain('<p className="mt-6 text-center text-xs text-muted-foreground select-text">{appVersionFooter()}</p>')
  })

  it('reads version, build and commit from staged bundle metadata with dev fallbacks', () => {
    for (const token of ['NEXT_PUBLIC_VAMO_VERSION', 'NEXT_PUBLIC_VAMO_BUILD', 'NEXT_PUBLIC_VAMO_COMMIT']) {
      expect(lib).toContain(token)
    }
  })

  it('formats the footer as Vamoverse <version> (build <n>) · <commit>', () => {
    process.env.NEXT_PUBLIC_VAMO_VERSION = '6.5'
    process.env.NEXT_PUBLIC_VAMO_BUILD = '9'
    process.env.NEXT_PUBLIC_VAMO_COMMIT = '753f50a'
    expect(appVersionFooter()).toBe('Vamoverse 6.5 (build 9) · 753f50a')
    delete process.env.NEXT_PUBLIC_VAMO_VERSION
    delete process.env.NEXT_PUBLIC_VAMO_BUILD
    delete process.env.NEXT_PUBLIC_VAMO_COMMIT
    expect(appVersionFooter()).toBe('Vamoverse 6.5 (build dev) · dev')
  })
})
