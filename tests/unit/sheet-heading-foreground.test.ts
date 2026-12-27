import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import { EmeraldPage } from '@/components/emerald/page'
import { Sheet } from '@/components/sheet'
import config from '../../tailwind.config'

const lum = ([r, g, b]: number[]) => {
  const c = [r, g, b].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const contrast = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
const WHITE = [255, 255, 255]

const rule = (css: string, selector: string) => css.match(new RegExp(`\\.${selector}\\s*\\{[^}]*\\}`))?.[0] ?? ''
const rgbOf = (decl: string) => (decl.match(/color:\s*rgb\((\d+)\s+(\d+)\s+(\d+)/) ?? []).slice(1, 4).map(Number)

describe('the shared Sheet heading has its own foreground', () => {
  const sheetProps = { title: 'Day', open: true, onClose: () => {}, children: createElement('p', null, 'Body') }
  const hero = renderToStaticMarkup(createElement(EmeraldPage, { title: 'Find', controls: createElement(Sheet, sheetProps) }))

  it('rendered under the Emerald hero, the dialog sits inside the dark-text mint hero and the heading names its own colour', () => {
    const heroAt = hero.indexOf('<div class="bg-ep-hero text-emerald-pearl-text-on-white">')
    const dialogAt = hero.indexOf('role="dialog"')
    const sheetAt = hero.indexOf('data-ep-sheet')
    expect(heroAt).toBeGreaterThan(-1)
    expect(dialogAt).toBeGreaterThan(heroAt)
    expect(dialogAt).toBeLessThan(sheetAt)
    expect(hero).toContain('data-ep-controls')
    expect(hero.indexOf('data-ep-controls')).toBeLessThan(dialogAt)
    expect(hero).toMatch(/role="dialog"[^>]*class="[^"]*\bbg-white\b/)
    expect(hero).toContain('<h2 tabindex="-1" class="text-[20px] font-bold leading-[1.3] text-emerald-pearl-text-on-white outline-none">Day</h2>')
    expect(hero).toContain('text-[15px] font-semibold text-emerald-pearl-fir')
  })

  it('the generated theme foreground clears 4.5:1 on the white panel, where the inherited hero foreground is 1.0:1', async () => {
    const css = (await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from: undefined })).css
    const foreground = rgbOf(rule(css, 'text-foreground'))
    expect(foreground).toEqual([25, 25, 27])
    expect(contrast(foreground, WHITE)).toBeGreaterThan(17)
    expect(rule(css, 'bg-white')).toMatch(/255 255 255/)
    const white = (readFileSync('src/app/globals.css', 'utf8').match(/--ep-white:\s*(\d+) (\d+) (\d+)/) ?? []).slice(1, 4).map(Number)
    expect(rule(css, 'text-emerald-pearl-text-on-green')).toContain('var(--ep-white)')
    expect(contrast(white, WHITE)).toBe(1)
  })

  it('keeps the mint band, the panel, Close button and children in their shared classes', () => {
    const src = readFileSync('src/components/sheet.tsx', 'utf8')
    expect(src).not.toContain('text-foreground')
    expect(src).toContain('<h2 ref={heading} tabIndex={-1} className="text-[20px] font-bold leading-[1.3] text-emerald-pearl-text-on-white outline-none">{title}</h2>')
    expect(src).toContain('rounded-t-[20px] bg-ep-hero px-5 py-4')
    expect(src).toContain('rounded-t-[20px] bg-white shadow-xl sm:max-w-[480px] sm:rounded-[20px]')
    expect(src).toContain('<button type="button" onClick={onClose} className="flex min-h-11 shrink-0 items-center text-[15px] font-semibold text-emerald-pearl-fir">')
  })
})
