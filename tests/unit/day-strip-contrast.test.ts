import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayStrip } from '@/components/calendar-day/date-nav'
import { EP } from '@/components/emerald/styles'

const strip = (date: string) => renderToStaticMarkup(createElement(DayStrip, { date, marked: new Set<string>() }))
const anchor = (markup: string, date: string) => new RegExp(`<a [^>]*data-date="${date}"[^>]*>.*?</a>`).exec(markup)![0]
const chip = (markup: string, date: string) => /<a [^>]*class="([^"]*)"[^>]*>/.exec(anchor(markup, date))![1].split(' ')
const letter = (markup: string, date: string) => /<small class="([^"]*)">/.exec(anchor(markup, date))![1].split(' ')

describe('Day date strip weekday letters on the mint hero', () => {
  it('only the picked day is filled; every other day is transparent words on the mint', () => {
    const markup = strip('2026-12-09')
    expect(chip(markup, '2026-12-09')).toContain('bg-[#4F7463]')
    expect(letter(markup, '2026-12-09')).toContain('text-white')
    for (const d of ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11', '2026-12-12']) {
      expect(chip(markup, d)).toContain('bg-transparent')
      expect(chip(markup, d)).not.toContain('bg-[#4F7463]')
      expect(chip(markup, d)).not.toContain('bg-white')
      expect(chip(markup, d)).not.toContain('border-emerald-pearl-line')
      expect(letter(markup, d)).toContain(EP.text.secondary)
    }
  })

  it('every other unpicked day is plain words on the mint, with or without Today in the strip', () => {
    const markup = strip('2026-12-09')
    for (const d of ['2026-12-06', '2026-12-08', '2026-12-10', '2026-12-11', '2026-12-12']) {
      expect(letter(markup, d)).toContain(EP.text.secondary)
      expect(letter(markup, d)).not.toContain('text-white')
      expect(chip(markup, d)).toContain('bg-transparent')
      expect(chip(markup, d)).not.toContain('bg-white')
    }
    const away = strip('2026-12-16')
    for (const d of ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-17', '2026-12-18', '2026-12-19']) {
      expect(letter(away, d)).toContain(EP.text.secondary)
      expect(chip(away, d)).toContain('bg-transparent')
    }
    const selected = strip('2026-12-07')
    expect(letter(selected, '2026-12-07')).toContain('text-white')
    expect(chip(selected, '2026-12-07')).toContain('bg-[#4F7463]')
  })

  it('each day stacks letter over number over dot in the middle, 11 px', () => {
    const markup = strip('2026-12-09')
    for (const d of ['2026-12-06', '2026-12-09']) {
      const classes = chip(markup, d)
      expect(classes).toContain('flex')
      expect(classes).toContain('flex-col')
      expect(classes).toContain('items-center')
      const day = anchor(markup, d)
      expect(day).toMatch(/<small class="[^"]*text-\[11px\][^"]*">/)
      expect(day).toMatch(/<b class="[^"]*text-\[11px\] font-bold[^"]*">/)
      expect(day.indexOf('<small')).toBeLessThan(day.indexOf('<b'))
      expect(day.indexOf('<b')).toBeLessThan(day.indexOf('<i'))
    }
  })

  it('calculated: every letter clears 4.5:1, on mint unpicked and on green picked', () => {
    const css = readFileSync(path.resolve(__dirname, '../../src/app/globals.css'), 'utf8')
    const token = (name: string) => /(\d+) (\d+) (\d+)/.exec(new RegExp(`--ep-${name}:\\s*([^;]+);`).exec(css)![1])!.slice(1).map(Number)
    expect(/--ep-hero:\s*205 237 222;/.test(css)).toBe(true)
    const hex = (name: string) => new RegExp(`--ep-${name}:\\s*#([0-9a-fA-F]{6});`).exec(css)![1].match(/../g)!.map((h) => parseInt(h, 16))
    const [white, green, hero, ink] = [token('white'), token('green'), token('hero'), token('ink')]
    const lum = (c: number[]) => c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
    const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    expect(ratio(hex('readable'), hero)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(ink, hero)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(white, green)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(green, hero)).toBeLessThan(4.5)
  })
})
