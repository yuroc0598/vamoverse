import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../../tailwind.config'
import { EmeraldPage } from '@/components/emerald/page'
import { EP, epButton, epChip } from '@/components/emerald/styles'
import { EP_THREAD_FRAME, EP_THREAD_SHEET } from '@/lib/thread-frame'

const globals = readFileSync('src/app/globals.css', 'utf8')
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(globals)?.[1].trim()

describe('the Emerald tokens hold the approved r6 final values', () => {
  it('base colours are the approved channels', () => {
    expect(token('ep-green')).toBe('79 116 99')
    expect(token('ep-deep')).toBe('18 75 61')
    expect(token('ep-mint')).toBe('71 155 122')
    expect(token('ep-lime')).toBe('183 217 135')
    expect(token('ep-white')).toBe('255 255 255')
    expect(token('ep-pearl')).toBe('232 241 236')
    expect(token('ep-ink')).toBe('29 33 36')
    expect(token('ep-muted')).toBe('113 132 122')
    expect(token('ep-red')).toBe('167 32 45')
    expect(token('ep-line')).toBe('228 232 230')
    expect(token('ep-sage')).toBe('111 153 134')
    expect(token('ep-pine')).toBe('36 68 51')
    expect(token('ep-fir')).toBe('36 71 59')
    expect(token('ep-page')).toBe('245 246 246')
  })

  it('derived colours use the final r6 mixes, not the earlier overridden ones', () => {
    expect(token('ep-readable')).toBe('#61686B')
    expect(token('ep-on-green-sub')).toContain('rgb(var(--ep-white)) 83%, rgb(var(--ep-green))')
    expect(token('ep-nav-inactive')).toContain('rgb(var(--ep-white)) 70%, rgb(var(--ep-deep))')
    expect(token('ep-hero')).toBe('205 237 222')
    expect(token('ep-hero-dark')).toBe('linear-gradient(115deg, #24473B, #54786A)')
  })

  it('the emerald-pearl colours resolve through the variables and keep their names', () => {
    const colors = (config.theme as unknown as { extend: { colors: Record<string, Record<string, string>> } }).extend.colors['emerald-pearl']
    expect(Object.keys(colors)).toEqual(expect.arrayContaining(['emerald-green', 'deep-emerald', 'jade-mint', 'fresh-lime', 'pure-white', 'pearl-white', 'text-on-green', 'text-on-white', 'secondary-text-on-white']))
    for (const value of Object.values(colors)) expect(value).toMatch(/^(rgb\(var\(--ep-[a-z-]+\) \/ <alpha-value>\)|var\(--ep-[a-z-]+\))$/)
  })
})

describe('EmeraldPage', () => {
  const html = renderToStaticMarkup(createElement(EmeraldPage, { title: 'Chat', controls: createElement('input', { id: 'c' }), footer: createElement('div', { id: 'f' }) }, createElement('p', { id: 'b' }, 'x')))

  it('renders the hero header, the controls, one full-width white sheet and the footer after it, in that order', () => {
    expect(html).toContain('data-ep-page')
    expect(html.indexOf('data-ep-header')).toBeLessThan(html.indexOf('data-ep-controls'))
    expect(html.indexOf('data-ep-controls')).toBeLessThan(html.indexOf('data-ep-sheet'))
    expect(html.indexOf('data-ep-sheet')).toBeLessThan(html.indexOf('id="f"'))
    expect((html.match(/data-ep-sheet/g) ?? []).length).toBe(1)
    expect(EP.sheet).not.toContain('rounded-t-[20px]')
    expect(EP.sheetDark).toContain('rounded-t-[20px]')
    expect(EP.sheet).toContain('bg-emerald-pearl-pure-white')
    expect(EP.sheet).toContain('px-4')
    expect(EP.sheet).toContain('pt-[15px]')
    expect(EP.sheet).toContain('pb-[23px]')
    expect(EP.hero).toContain('bg-ep-hero')
  })

  it('leaves the controls strip out when there are no controls', () => {
    expect(renderToStaticMarkup(createElement(EmeraldPage, { title: 'T' }, 'x'))).not.toContain('data-ep-controls')
  })
})

describe('the pinned band stays at the top while the rest scrolls', () => {
  it('renders nothing pinned by default, so existing pages look exactly as before', () => {
    const plain = renderToStaticMarkup(createElement(EmeraldPage, { title: 'T' }, 'body'))
    expect(plain).not.toContain('data-ep-pinned')
    expect(plain).not.toContain('sticky top-0')
  })

  it('sticks the pinned band to the top with the tone background', () => {
    expect(EP.pinned).toContain('sticky top-0 z-10')
    const mint = renderToStaticMarkup(createElement(EmeraldPage, { title: 'T', pinned: 'tabs' }, 'body'))
    expect(mint).toContain('<div data-ep-pinned="true" class="sticky top-0 z-10 bg-ep-hero text-emerald-pearl-text-on-white">tabs</div>')
    expect(mint.indexOf('data-ep-pinned')).toBeLessThan(mint.indexOf('data-ep-sheet'))
    const dark = renderToStaticMarkup(createElement(EmeraldPage, { title: 'T', tone: 'dark', pinned: 'tabs' }, 'body'))
    expect(dark).toContain('data-ep-pinned="true" class="sticky top-0 z-10 bg-ep-hero-dark text-emerald-pearl-text-on-green"')
    const bar = renderToStaticMarkup(createElement(EmeraldPage, { title: 'T', tone: 'bar', pinned: 'tabs' }, 'body'))
    expect(bar).toContain('data-ep-pinned="true" class="sticky top-0 z-10 bg-emerald-pearl-page text-emerald-pearl-text-on-white"')
    expect(bar.indexOf('data-ep-pinned')).toBeLessThan(bar.indexOf('data-ep-header'))
  })
})

describe('buttons and chips follow the r6 surface rules', () => {
  it('on mint: primary stays white with Emerald text, secondary is a white pill with dark words, chips are green selected and white with a line until selected', () => {
    expect(epButton({ surface: 'green', variant: 'primary' })).toContain('bg-emerald-pearl-pure-white')
    expect(epButton({ surface: 'green', variant: 'primary' })).toContain('text-emerald-pearl-emerald-green')
    expect(epButton({ surface: 'green', variant: 'secondary' })).toContain('border-emerald-pearl-line')
    expect(epButton({ surface: 'green', variant: 'secondary' })).toContain('bg-white')
    expect(epButton({ surface: 'green', variant: 'secondary' })).toContain('text-emerald-pearl-fir')
    expect(epChip({ surface: 'green', selected: false })).toContain('bg-white')
    expect(epChip({ surface: 'green', selected: false })).toContain('border-emerald-pearl-line')
    expect(epChip({ surface: 'green', selected: true })).toContain('bg-emerald-pearl-emerald-green')
    expect(epChip({ surface: 'green', selected: true })).toContain('text-white')
  })

  it('on the sheet: primary is Emerald with white text, secondary is Pearl with Clay, destructive is red text, filled destructive is a red-lined button', () => {
    expect(epButton({ surface: 'sheet', variant: 'primary' })).toContain('bg-emerald-pearl-emerald-green')
    expect(epButton({ surface: 'sheet', variant: 'secondary' })).toContain('bg-emerald-pearl-pearl-white')
    expect(epButton({ surface: 'sheet', variant: 'destructive' })).toContain('text-emerald-pearl-alert-red')
    expect(epButton({ surface: 'sheet', variant: 'destructiveFilled' })).toContain('bg-white')
    expect(epButton({ surface: 'sheet', variant: 'destructiveFilled' })).toContain('border-emerald-pearl-sage')
    expect(epButton({ surface: 'sheet', variant: 'destructiveFilled' })).toContain('text-emerald-pearl-alert-red')
    expect(epButton({ surface: 'sheet', variant: 'choice' })).toContain('border-emerald-pearl-emerald-green')
    expect(epButton({ surface: 'sheet', variant: 'choice' })).toContain('text-emerald-pearl-emerald-green')
    expect(epButton({ surface: 'sheet', variant: 'choiceRed' })).toContain('border-emerald-pearl-sage')
    expect(epButton({ surface: 'sheet', variant: 'choiceRed' })).toContain('text-emerald-pearl-alert-red')
    expect(epButton({ surface: 'sheet', variant: 'primary', size: 'question' })).toContain('min-h-12 w-full rounded-xl')
    expect(epChip({ surface: 'sheet', selected: true })).toContain('bg-emerald-pearl-emerald-green')
    expect(epChip({ surface: 'sheet', selected: false })).toContain('bg-emerald-pearl-pearl-white')
  })
})

describe('every shared class generates CSS with the real configuration', () => {
  const tokens = (value: unknown): string[] => (typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : value && typeof value === 'object' ? Object.values(value).flatMap(tokens) : [])
  const all = new Set<string>([
    ...tokens(EP),
    ...EP_THREAD_FRAME.split(/\s+/),
    ...EP_THREAD_SHEET.split(/\s+/),
    ...['green', 'sheet'].flatMap((surface) => ['primary', 'secondary', 'tinted', 'destructive', 'destructiveFilled', 'outline', 'cancel'].flatMap((variant) => epButton({ surface: surface as 'green' | 'sheet', variant: variant as 'primary' }).split(/\s+/))),
    ...['green', 'sheet'].flatMap((surface) => [true, false].flatMap((selected) => epChip({ surface: surface as 'green' | 'sheet', selected }).split(/\s+/))),
  ])
  const escape = (cls: string) => cls.replace(/[^a-zA-Z0-9_-]/g, (c) => (c === ',' ? '\\2c ' : `\\${c}`))

  it('has a rule for each class, so a class outside the scanned folders cannot silently do nothing', async () => {
    const result = await postcss([tailwindcss({ ...config, content: [{ raw: [...all].join(' '), extension: 'html' }] })]).process('@tailwind utilities;', { from: undefined })
    const missing = [...all].filter((cls) => !result.css.includes(`.${escape(cls)}`))
    expect(missing).toEqual([])
    expect(all.size).toBeGreaterThan(60)
  })

  it('the shared files live where Tailwind scans', () => {
    const content = config.content as string[]
    expect(content.some((c) => c.startsWith('./src/components/'))).toBe(true)
  })
})

describe('the shell makes room for an Emerald page without hiding its last control', () => {
  const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
  it('removes its own padding and its scroll container so the sticky composer works', () => {
    expect(shell).toContain('has-[[data-ep-page]]:p-0')
    expect(shell).toContain('has-[[data-ep-page]]:overflow-x-clip')
  })
  it('keeps the page clear of the fixed tab bar and sticks the footer above it', () => {
    expect(EP.shell).toContain('max-md:pb-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))]')
    expect(EP.sheetFooter).toContain('sticky')
    expect(EP.sheetFooter).toContain('bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))]')
  })
})

describe('inputs and confirmations follow the UX ruling', () => {
  it('the generic sheet input carries the line rim and the auth input the sage rim on white', () => {
    expect(EP.inputSheet).toContain('border-emerald-pearl-line ')
    expect(EP.inputSheet).not.toContain('jade-mint')
    expect(EP.inputAuth).toContain('border-emerald-pearl-sage ')
    expect(EP.inputAuth).toContain('bg-white')
    expect(EP.inputAuth).toContain('min-h-[52px]')
  })

  it('the sign-out alert is the white box: centred title and sentence, a divided row of green and red words', () => {
    expect(EP.confirm.alertSurface).toContain('bg-white text-center')
    expect(EP.confirm.alertSurface).not.toContain('bg-ep-hero')
    expect(EP.confirm.alertTitle).toContain('text-[20px] font-bold')
    expect(EP.confirm.alertBody).toContain('text-[13px]')
    expect(EP.confirm.alertRow).toContain('grid-cols-2')
    expect(EP.confirm.alertRow).toContain('divide-x')
    expect(EP.confirm.alertGo).toContain('text-emerald-pearl-emerald-green')
    expect(EP.confirm.alertDanger).toContain('text-emerald-pearl-alert-red')
    const source = readFileSync('src/lib/client/choose.tsx', 'utf8')
    expect(source).toContain('alert?: boolean')
    expect(source).toContain('EP.confirm.alertSurface')
  })

  it('the shared confirmation is the mint-top box: 330px, 20px corners, dimmed scrim, stacked 48px buttons', () => {
    expect(EP.confirm.surface).toContain('rounded-[20px]')
    expect(EP.confirm.surface).toContain('max-w-[330px]')
    expect(EP.confirm.scrim).toContain('bg-emerald-pearl-text-on-white/[0.28]')
    expect(EP.confirm.top).toContain('bg-ep-hero')
    expect(EP.confirm.title).toContain('text-[20px] font-bold')
    expect(EP.confirm.body).toContain('text-[13px]')
    expect(EP.confirm.actions).toContain('grid gap-2')
    expect(epButton({ surface: 'sheet', variant: 'cancel' })).toContain('text-emerald-pearl-emerald-green')
    expect(epButton({ surface: 'sheet', variant: 'destructiveFilled' })).toContain('text-emerald-pearl-alert-red')
    const source = readFileSync('src/components/confirm-cancel.tsx', 'utf8')
    expect(source).toContain("tone = 'default'")
    expect(source).toContain('EP.confirm.surface')
    expect(source).toContain("e.key === 'Escape'")
    expect(source).toContain('autoFocus')
    expect(source).toContain('<Button variant={variant} className="w-full text-red-700"')
  })
})

describe('the auth seams are opt-in and leave other sheets alone', () => {
  it('the auth layout adds a flex column to the sheet only when asked, so a short form can push its footer down and a tall one scrolls in normal flow', () => {
    const plain = renderToStaticMarkup(createElement(EmeraldPage, { title: 'T' }, 'x'))
    const auth = renderToStaticMarkup(createElement(EmeraldPage, { title: 'T', sheetLayout: 'auth' }, 'x'))
    expect(plain).not.toMatch(/data-ep-sheet="true" class="[^"]*\bflex flex-col\b/)
    expect(auth).toMatch(/data-ep-sheet="true" class="[^"]*\bflex flex-col\b/)
    expect(EP.sheetAuth).toBe('flex flex-col')
    expect(EP.sheet).toContain('min-w-0 flex-1')
  })

  it('the chevron mark is a static 25px white tile and the default mark is unchanged', async () => {
    const { EpMark } = await import('@/components/emerald/controls')
    const chevron = renderToStaticMarkup(createElement(EpMark, { variant: 'chevron' }))
    expect(chevron).toContain('h-[25px] w-[25px]')
    expect(chevron).toContain('rounded-[8px]')
    expect(chevron).not.toContain('rounded-lg')
    expect(chevron).toContain('bg-emerald-pearl-deep-emerald')
    expect(chevron).not.toContain('lucide')
    expect(chevron).toContain('width="25" height="25"')
    expect(chevron).toContain('<polygon')
    expect(chevron).toContain('fill="#B7D987"')
    expect(chevron).toContain('fill="#FFFFFF"')
    expect(chevron).toContain('aria-hidden="true"')
    expect(chevron).not.toContain('<a ')
    const tile = renderToStaticMarkup(createElement(EpMark))
    expect(tile).toContain('h-8 w-8')
    expect(tile).toContain('fill="#B7D987"')
  })
})

describe('the chevron mark corner is an exact 8px, not the repository radius token', () => {
  it('generates border-radius 8px for the corner class, while rounded-lg maps to the shared radius variable', async () => {
    const css = (await postcss([tailwindcss({ ...config, content: [{ raw: 'rounded-[8px] rounded-lg', extension: 'html' }] })]).process('@tailwind utilities;', { from: undefined })).css
    expect(css).toMatch(/\.rounded-\\\[8px\\\]\s*\{\s*border-radius:\s*8px;?\s*\}/)
    expect(css).toMatch(/\.rounded-lg\s*\{\s*border-radius:\s*var\(--radius\)/)
  })
})
