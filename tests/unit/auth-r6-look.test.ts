import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { EP, epButton } from '@/components/emerald/styles'

const screen = readFileSync('src/app/login/auth-screen.tsx', 'utf8')
const choose = readFileSync('src/app/login/choose-password.tsx', 'utf8')
const page = readFileSync('src/app/login/page.tsx', 'utf8')
const form = readFileSync('src/app/login/login-form.tsx', 'utf8')
const css = readFileSync('src/app/globals.css', 'utf8')

const rgb = (hex: string) => [16, 8, 0].map((s) => (parseInt(hex.slice(1), 16) >> s) & 255)
const channel = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const luminance = (hex: string) => { const [r, g, b] = rgb(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b) }
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const varOf = (name: string) => { const m = new RegExp(`--ep-${name}: (\\d+) (\\d+) (\\d+);`).exec(css); expect(m, name).not.toBeNull(); return '#' + m!.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase() }

const green = varOf('green'), white = varOf('white'), pearl = varOf('pearl'), ink = varOf('ink'), muted = varOf('muted')
const hexOf = (name: string) => { const m = new RegExp(`--ep-${name}:\\s*(#[0-9a-fA-F]{6});`).exec(css); expect(m, name).not.toBeNull(); return m![1].toUpperCase() }
const readable = hexOf('readable')
const hero = varOf('hero')

describe('r6 auth screens are built on the Emerald foundation and nothing else', () => {
  it('uses no hex colour and no raw palette utility in the three screens; every colour comes from EP, EpButton or the foundation pieces', () => {
    for (const [name, file] of [['auth-screen', screen], ['choose-password', choose], ['page', page], ['login-form', form]] as const) {
      expect(file.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], `${name} hex`).toEqual([])
      expect(file.match(/(?:^|[\s"'`:])(?:bg|text|border|ring|outline|from|to|via|fill|stroke|divide|placeholder)-(?:emerald|jade|clay|court|ball|slate|gray|zinc|stone|neutral|red|green|white|black)\b[\w/-]*/g) ?? [], `${name} raw palette`).toEqual([])
    }
    expect(screen).toContain("from '@/components/emerald/styles'")
    expect(screen).toContain("import { EmeraldPage } from '@/components/emerald/page'")
    expect(screen).toContain("from '@/components/emerald/controls'")
    expect(screen).toContain('brand={<AuthBrand />}')
    expect(screen).not.toMatch(/<Logo\b|components\/brand|<Link\b|next\/link|href=|AuthMark/)
    expect(screen).not.toMatch(/<EpMark[^>]*(onClick|tabIndex|href)/)
    const brand = screen.slice(screen.indexOf('function AuthBrand'), screen.indexOf('export function AuthFrame'))
    expect(brand).toContain('<EpMark variant="chevron" />')
    expect(brand).toContain('{C.brand}')
    expect(brand).toContain('EP.text.title')
    expect(brand).not.toMatch(/aria-hidden|<a\b|<button|tabIndex|onClick|href|<Link\b/)
    expect(contrast(ink, hero), 'dark wordmark on the mint hero').toBeGreaterThan(4.5)
  })

  it('puts the title in the Emerald hero above one white sheet, full width, with no card, and mounts without the app shell', () => {
    expect(screen).toContain('<EmeraldPage title={title} size="default" titleSize="large" brand={<AuthBrand />} className="max-md:pb-0" sheetLayout="auth"')
    expect(screen).not.toMatch(/data-ep-page|EP\.shell|EP\.hero|<EmeraldHeader|<EmeraldSheet/)
    expect(screen.slice(screen.indexOf('export function AuthScreen')).includes('<h1')).toBe(false)
    expect(EP.shell).toContain('max-md:pb-[var(--tab-bar-height')
    expect(EP.sheet).not.toContain('rounded-t-[20px]')
    expect(EP.sheet).toContain('bg-emerald-pearl-pure-white')
    expect(EP.hero).toContain('bg-ep-hero')
    expect(page).not.toMatch(/rounded-\[22px\]|shadow-|px-5|py-9|bg-\[/)
    expect(page.match(/<main>/g)).toHaveLength(1)
    expect(choose).toContain('<AuthFrame title={AUTH_COPY.setPasswordTitle} subtitle={AUTH_COPY.setPasswordWhy}>')
    expect(page).not.toContain('Logo')
  })

  it('takes the foundation roles for the controls: sheet inputs, primary and secondary sheet buttons, link and secondary text', () => {
    expect(screen).toContain("cn(EP.inputAuth, 'text-base')")
    expect(screen).not.toContain('EP.inputSheet')
    expect((screen.match(/EP\.inputAuth/g) ?? []).length).toBe(2)
    expect((screen.match(/fieldInput/g) ?? []).length).toBeGreaterThanOrEqual(4)
    expect(screen).toContain('EP.authPrefix')
    expect((screen.match(/<EpButton /g) ?? []).length).toBe(2)
    expect(screen).toContain('<EpButton type="submit" surface="sheet" variant="primary" size="auth"')
    expect(screen).toContain('<EpButton surface="sheet" variant="outline" size="auth"')
    expect(screen).toContain('disabled ? EP.text.secondary : EP.text.link')
    expect(screen).toContain('EP.text.secondary')
    expect(screen).not.toContain('EP.text.onGreenQuiet')
    expect(choose).toContain('<EpButton type="submit" surface="sheet" variant="primary" size="auth"')
    expect(choose).toContain('cn(EP.inputAuth, ')
    expect(choose).not.toContain('EP.pearlStrip')
    expect(epButton({ surface: 'sheet', variant: 'primary' })).toContain('bg-emerald-pearl-emerald-green')
    expect(epButton({ surface: 'sheet', variant: 'primary' })).toContain('disabled:bg-emerald-pearl-pearl-white')
  })

  it('lets the form fill the sheet inset from the title edge, as the frozen r6 sheet does, instead of a centered fixed column', () => {
    const column = /const column = '([^']*)'/.exec(screen)?.[1] ?? ''
    expect(column).toBe('flex w-full flex-col')
    expect(column).not.toMatch(/mx-auto|max-w-|w-\[|min-w-/)
    expect(screen).not.toMatch(/max-w-\[(?:4|5)\d\dpx\]|mx-auto/)
    expect(choose).not.toMatch(/mx-auto|max-w-/)
  })

  it('keeps the short-form footer at the bottom only through the opt-in auth sheet layout, with the static chevron mark and no new tab stop', () => {
    expect(EP.sheetAuth).toBe('flex flex-col')
    expect(EP.sheet).not.toContain('flex-col')
    expect(screen).toContain('sheetLayout="auth"')
    expect(screen).toContain("cn(column, 'min-h-[420px] flex-1')")
    expect(screen).toContain('className="flex min-h-[420px] flex-1 flex-col"')
    expect(screen).toContain('<footer className={cn(recover ? \'mt-6 text-center text-sm leading-5\' : \'mt-auto pt-8 text-center text-sm leading-5\', EP.text.secondary)}>')
    expect(screen).not.toMatch(/fixed|sticky|h-screen|min-h-screen|100dvh|100vh/)
  })

  it('keeps every state reachable without colour alone: labelled eye with pressed state, alert role, aria-invalid, focus outline and 44px targets', () => {
    expect(screen).toContain('aria-pressed={shown}')
    expect(screen).toContain('aria-label={shown ? C.hidePassword : C.showPassword}')
    expect(screen).toContain('role="alert"')
    expect((screen.match(/aria-invalid=/g) ?? []).length).toBeGreaterThanOrEqual(4)
    expect(screen).toContain('focus-visible:outline-current')
    expect(screen).toContain('inline-flex min-h-11')
    expect(screen).toContain('data-[active]:ring-1 data-[active]:ring-current')
    expect(screen + choose).not.toMatch(/text-red|alert-red|EP\.text\.danger|variant="destructive"/)
  })

  it('clears 4.5:1 for text on the real backgrounds, and the input rim is the doc sage colour', () => {
    expect(contrast(ink, white)).toBeGreaterThan(4.5)
    expect(contrast(readable, white), 'labels, notices, footer, placeholder, eye').toBeGreaterThan(4.5)
    expect(contrast(readable, pearl), 'disabled primary text').toBeGreaterThan(4.5)
    expect(contrast(green, white), 'links').toBeGreaterThan(4.5)
    expect(contrast(white, green), 'primary button text').toBeGreaterThan(4.5)
    expect(contrast(ink, pearl), 'secondary button text').toBeGreaterThan(4.5)
    expect(contrast(ink, hero), 'title and brand on mint').toBeGreaterThan(4.5)
    expect(contrast(readable, hero), 'subtitle on mint').toBeGreaterThan(4.5)
    expect(contrast(muted, white), 'the raw secondary token fails on white').toBeLessThan(4.5)
    expect(EP.inputAuth).toContain('border border-emerald-pearl-sage ')
    expect(EP.inputAuth).not.toContain('jade-mint')
    expect(EP.inputAuth).toContain('bg-white')
    expect(EP.authPrefix).toContain('border-emerald-pearl-line')
    expect(varOf('sage')).toBe('#6F9986')
    expect(contrast(readable, pearl), 'placeholder text on the Pearl fill').toBeGreaterThan(4.5)
    expect(contrast(ink, pearl), 'typed text on the Pearl fill').toBeGreaterThan(4.5)
    expect(epButton({ surface: 'sheet', variant: 'outline', size: 'auth' })).toContain('border-emerald-pearl-line')
    expect(epButton({ surface: 'sheet', variant: 'outline', size: 'auth' })).toContain('min-h-[52px]')
  })
})
