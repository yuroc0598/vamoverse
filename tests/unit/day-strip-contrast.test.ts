import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayStrip } from '@/components/calendar-day/date-nav'
import { EP } from '@/components/emerald/styles'

const strip = (date: string, today: string) => renderToStaticMarkup(createElement(DayStrip, { date, today, marked: new Set<string>() }))
const chip = (markup: string, date: string) => new RegExp(`<a [^>]*data-date="${date}"[^>]*>.*?</a>`).exec(markup)![0]
const letter = (markup: string, date: string) => /<small class="([^"]*)">/.exec(chip(markup, date))![1].split(' ')
const FILL = 'bg-white/[0.14]'

describe('Day date strip weekday letters on the green hero', () => {
  it('Today while another day is selected sits on the 14% white chip fill and gets the white letter class', () => {
    const markup = strip('2026-12-09', '2026-12-07')
    expect(chip(markup, '2026-12-07')).toContain(FILL)
    expect(letter(markup, '2026-12-07')).toContain(EP.text.onGreen)
    expect(letter(markup, '2026-12-07')).not.toContain(EP.text.onGreenSub)
  })

  it('the selected chip and every ordinary unselected chip keep their classes', () => {
    const markup = strip('2026-12-09', '2026-12-07')
    expect(letter(markup, '2026-12-09')).toContain(EP.text.link)
    expect(chip(markup, '2026-12-09')).toContain('bg-emerald-pearl-pure-white')
    for (const d of ['2026-12-06', '2026-12-08', '2026-12-10', '2026-12-11', '2026-12-12']) {
      expect(letter(markup, d)).toContain(EP.text.onGreenSub)
      expect(letter(markup, d)).not.toContain(EP.text.onGreen)
      expect(chip(markup, d)).toContain('bg-transparent')
      expect(chip(markup, d)).not.toContain(FILL)
    }
  })

  it('Today selected, and a strip that does not contain Today, are unchanged', () => {
    const selected = strip('2026-12-07', '2026-12-07')
    expect(letter(selected, '2026-12-07')).toContain(EP.text.link)
    expect(letter(selected, '2026-12-07')).not.toContain(EP.text.onGreen)
    const away = strip('2026-12-16', '2026-12-07')
    for (const d of ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-17', '2026-12-18', '2026-12-19']) expect(letter(away, d)).toContain(EP.text.onGreenSub)
    for (const d of ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-17', '2026-12-18', '2026-12-19']) expect(chip(away, d)).not.toContain(FILL)
  })

  // Calculated, not measured: the --ep-* tokens from globals.css, the hero gradient end stop and the chip's 14% white fill.
  it('calculated: white clears 4.5:1 on the retained Today chip background and on the lightest hero-plus-fill state; the old on-green-sub pair did not', () => {
    const css = readFileSync(path.resolve(__dirname, '../../src/app/globals.css'), 'utf8')
    const token = (name: string) => /(\d+) (\d+) (\d+)/.exec(new RegExp(`--ep-${name}:\\s*([^;]+);`).exec(css)![1])!.slice(1).map(Number)
    expect(/--ep-hero:\s*linear-gradient\(110deg, rgb\(var\(--ep-deep\)\), rgb\(var\(--ep-green\)\) 58%, color-mix\(in srgb, rgb\(var\(--ep-green\)\) 94%, rgb\(var\(--ep-mint\)\)\)\)/.test(css)).toBe(true)
    expect(/--ep-on-green-sub:\s*color-mix\(in srgb, rgb\(var\(--ep-white\)\) 83%, rgb\(var\(--ep-green\)\)\)/.test(css)).toBe(true)
    const [white, green, mint] = [token('white'), token('green'), token('mint')]
    const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v * t + b[i] * (1 - t))
    const lum = (c: number[]) => c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
    const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    const sub = mix(white, green, 0.83).map(Math.round)
    const retained = [54, 113, 98]
    expect(ratio(sub, retained)).toBeLessThan(4.5)
    expect(ratio(white, retained)).toBeGreaterThanOrEqual(4.5)
    const heroEnd = mix(green, mint, 0.94)
    const lightestFill = mix(white, heroEnd, 0.14)
    expect(ratio(white, lightestFill)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(sub, lightestFill)).toBeLessThan(4.5)
  })
})
