import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import postcss, { type Rule } from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../../tailwind.config'
import { MoreMenu } from '@/components/calendar-card'
import { GapChoice } from '@/app/(app)/calendar/gap/gap-choice'
import { GapHeader } from '@/app/(app)/calendar/gap/gap-header'

const MD = '(min-width: 768px)'
const BELOW_MD = 'not all and (min-width: 768px)'

const items = [{ href: '/me/public-page#courts', label: 'Courts' }, { href: '/calendar/gap?view=day&date=2026-12-05', label: 'Time between lessons' }]
const decode = (text: string) => text.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
const header = renderToStaticMarkup(createElement(GapHeader, { href: '/calendar?view=day&date=2026-12-05' }))
const choice = (gapMinutes: 0 | 15 | 30) => renderToStaticMarkup(createElement(GapChoice, { initial: { gapMinutes, revision: 1 }, today: '2026-12-05', chatBoundary: 'b' }))
const more = renderToStaticMarkup(createElement(MoreMenu, { items, look: 'coach' }))
const html = [header, choice(0), choice(15), choice(30), more].join('\n')

const classesIn = (markup: string) => new Set([...markup.matchAll(/class="([^"]*)"/g)].flatMap((m) => decode(m[1]).split(/\s+/)).filter(Boolean))

const escape = (cls: string) => cls.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)

async function emitted() {
  const result = await postcss([tailwindcss({ ...config, content: [{ raw: decode(html), extension: 'html' }] })]).process('@tailwind utilities;', { from: undefined })
  const rules: { selector: string; media: string | null; chain: string[]; decls: Record<string, string> }[] = []
  result.root.walkRules((rule: Rule) => {
    const chain: string[] = []
    for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type === 'atrule' && (parent as unknown as { name: string }).name === 'media') chain.push((parent as unknown as { params: string }).params)
    }
    const media = chain.find((m) => m === MD || m === BELOW_MD) ?? null
    const decls: Record<string, string> = {}
    rule.walkDecls((d) => { decls[d.prop] = d.value })
    for (const selector of rule.selectors) rules.push({ selector, media, chain, decls })
  })
  return rules
}

const rulesOf = (rules: Awaited<ReturnType<typeof emitted>>, cls: string) => rules.filter((r) => r.selector === `.${escape(cls)}` || r.selector.startsWith(`.${escape(cls)}:`) || r.selector.startsWith(`.${escape(cls)}::`) || r.selector.startsWith(`.${escape(cls)} `))

describe('the emitted responsive CSS for Time between lessons and the coach More menu', () => {
  const used = classesIn(html)

  it('emits every md: class only inside min-width 768px, every max-md: class only below it, and plain classes unconditionally', async () => {
    const rules = await emitted()
    let seen = 0
    for (const cls of used) {
      if (!/^(md|max-md):/.test(cls)) continue
      const found = rulesOf(rules, cls)
      expect(found.length, cls).toBeGreaterThan(0)
      for (const rule of found) expect(rule.media, cls).toBe(cls.startsWith('max-md:') ? BELOW_MD : MD)
      seen += 1
    }
    expect(seen).toBeGreaterThan(40)
    for (const cls of ['h-11', 'w-11', 'min-h-11', 'sr-only']) for (const rule of rulesOf(rules, cls)) expect(rule.media, cls).toBeNull()
  })

  it('makes the mobile chevron a 44 by 44 target and restores the old desktop Back label and layout from md', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => rulesOf(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    expect(decl('h-11', 'height')).toBe('2.75rem')
    expect(decl('w-11', 'width')).toBe('2.75rem')
    expect(header).toContain('flex h-11 w-11 shrink-0 items-center justify-center')
    expect(header).not.toContain('w-9')
    expect(decl('md:w-fit', 'width')).toBe('fit-content')
    expect(decl('md:h-auto', 'height')).toBe('auto')
    expect(decl('md:min-h-11', 'min-height')).toBe('2.75rem')
    expect(decl('md:justify-start', 'justify-content')).toBe('flex-start')
    expect(decl('md:text-sm', 'font-size')).toBe('0.875rem')
    expect(decl('md:text-2xl', 'font-size')).toBe('1.5rem')
    expect(decl('md:block', 'display')).toBe('block')
    expect(decl('md:not-sr-only', 'position')).toBe('static')
    expect(decl('max-md:text-[17px]', 'font-size')).toBe('17px')
    expect(decl('max-md:truncate', 'text-overflow')).toBe('ellipsis')
  })

  it('restores the old desktop option list: bordered white group, divided rows, trailing check, no leading marker, semibold selected text', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => rulesOf(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    const markup = choice(15)
    for (const token of ['md:overflow-hidden', 'md:rounded-2xl', 'md:border', 'md:bg-white', 'md:block', 'md:divide-y', 'md:justify-between', 'md:rounded-none', 'md:border-0', 'md:bg-transparent', 'md:px-4', 'md:py-2', 'md:text-sm', 'md:font-semibold', 'md:hidden', 'max-md:hidden']) expect(classesIn(markup), token).toContain(token)
    expect(decl('md:rounded-2xl', 'border-radius')).toBe('1rem')
    expect(decl('md:rounded-none', 'border-radius')).toBe('0px')
    expect(decl('md:border-0', 'border-width')).toBe('0px')
    expect(decl('md:bg-transparent', 'background-color')).toBe('transparent')
    expect(decl('md:hidden', 'display')).toBe('none')
    expect(decl('max-md:hidden', 'display')).toBe('none')
    expect(decl('md:font-semibold', 'font-weight')).toBe('600')
    expect(rulesOf(rules, 'md:divide-y').every((r) => r.media === MD)).toBe(true)
  })

  it('keeps the dark More popup below md only and the white panel from md', async () => {
    const rules = await emitted()
    for (const cls of ['max-md:bg-[#343437]', 'max-md:text-white', 'max-md:w-[205px]', "max-md:before:content-['']", "max-md:[&:not(:first-child)]:after:content-['']"]) {
      const found = rulesOf(rules, cls)
      expect(found.length, cls).toBeGreaterThan(0)
      for (const rule of found) expect(rule.media, cls).toBe(BELOW_MD)
    }
    for (const cls of ['md:w-56', 'md:border', 'md:bg-white', 'md:shadow-lg', 'md:rounded-lg', 'md:px-3', 'md:text-sm', 'md:hover:bg-gray-50']) {
      const found = rulesOf(rules, cls)
      expect(found.length, cls).toBeGreaterThan(0)
      for (const rule of found) expect(rule.media, cls).toBe(MD)
    }
  })
})

describe('the mobile coach More density and Gap grouping', () => {
  it('sets the More labels to a 22px size on a 30px line with 8px block padding, and the 44px minimum stays', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => rulesOf(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    expect(decl('max-md:text-[22px]', 'font-size')).toBe('22px')
    expect(decl('max-md:leading-[30px]', 'line-height')).toBe('30px')
    expect(decl('max-md:py-2', 'padding-top')).toBe('0.5rem')
    expect(decl('max-md:py-2', 'padding-bottom')).toBe('0.5rem')
    expect(decl('min-h-11', 'min-height')).toBe('2.75rem')
    expect(decl('p-1', 'padding')).toBe('0.25rem')
    expect(decl('max-md:w-[205px]', 'width')).toBe('205px')
    for (const cls of ['max-md:text-[22px]', 'max-md:leading-[30px]', 'max-md:py-2']) for (const rule of rulesOf(rules, cls)) expect(rule.media, cls).toBe(BELOW_MD)
    expect(decl('md:text-sm', 'font-size')).toBe('0.875rem')
  })

  it('predicts about 130px for one single-line plus one wrapped item with 4px panel insets, without a fixed panel height', async () => {
    const rules = await emitted()
    const px = (cls: string, prop: string) => {
      const value = rulesOf(rules, cls).find((r) => r.decls[prop] !== undefined)!.decls[prop]
      return value.endsWith('rem') ? parseFloat(value) * 16 : parseFloat(value)
    }
    const line = px('max-md:leading-[30px]', 'line-height')
    const pad = px('max-md:py-2', 'padding-top')
    const min = px('min-h-11', 'min-height')
    const inset = px('p-1', 'padding')
    const row = (lines: number) => Math.max(min, lines * line + pad * 2)
    expect(row(1)).toBe(46)
    expect(row(2)).toBe(76)
    expect(row(1) + row(2) + inset * 2).toBe(130)
    expect(classesIn(more).has('max-md:h-[129px]')).toBe(false)
    const panelClasses = decode(/<div class="(absolute [^"]*)">/.exec(more)![1]).split(' ')
    expect(panelClasses.some((c) => /^(md:|max-md:)?(h|min-h|max-h)-/.test(c))).toBe(false)
  })

  it('draws one 1px #e3e3e6 line under the Gap header on mobile only and keeps the header content in place', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => rulesOf(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    for (const token of ['max-md:-mx-4', 'max-md:border-b', 'max-md:border-[#e3e3e6]', 'max-md:px-4']) {
      expect(classesIn(header), token).toContain(token)
      for (const rule of rulesOf(rules, token)) expect(rule.media, token).toBe(BELOW_MD)
    }
    expect(decl('max-md:border-b', 'border-bottom-width')).toBe('1px')
    expect(decl('max-md:border-[#e3e3e6]', 'border-color')).toContain('227 227 230')
    expect(decl('max-md:-mx-4', 'margin-left')).toBe('-1rem')
    expect(decl('max-md:px-4', 'padding-left')).toBe('1rem')
    expect(header.match(/<hr/g)).toBeNull()
  })

  it('groups the three rows into one 12px #e5e7eb edge with no exposed gaps below md, and restores the old group from md', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => rulesOf(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    const markup = choice(15)
    const group = /<div role="radiogroup"[^>]*class="([^"]*)"/.exec(markup)![1].split(' ')
    for (const token of ['max-md:overflow-hidden', 'max-md:rounded-xl', 'max-md:border', 'max-md:border-[#e5e7eb]', 'md:block', 'md:divide-y']) expect(group, token).toContain(token)
    expect(group.some((t) => t.includes('gap-'))).toBe(false)
    expect(decl('max-md:rounded-xl', 'border-radius')).toBe('0.75rem')
    expect(decl('max-md:border', 'border-width')).toBe('1px')
    expect(decl('max-md:border-[#e5e7eb]', 'border-color')).toContain('229 231 235')
    for (const token of group.filter((t) => t.startsWith('max-md:'))) for (const rule of rulesOf(rules, token)) expect(rule.media, token).toBe(BELOW_MD)
    for (const label of markup.match(/<label[^>]*class="[^"]*"/g)!) expect(label).toContain('max-md:leading-[1.35]')
    expect(decl('max-md:leading-[1.35]', 'line-height')).toBe('1.35')
  })

  it('keeps the warm selected row, the accent stroke, the square marker, 44px rows and the native radios', () => {
    const markup = choice(15)
    const labels = markup.match(/<label[^>]*class="[^"]*"/g)!.map(decode)
    expect(labels.map((l) => l.includes('border-[#c2410c] bg-[#fff1e8]'))).toEqual([false, true, false])
    expect(labels.every((l) => l.includes('min-h-11') && l.includes('rounded-xl') && l.includes('border '))).toBe(true)
    expect(markup.match(/type="radio"/g)).toHaveLength(3)
    expect([...markup.matchAll(/<span aria-hidden="true"[^>]*class="([^"]*)"/g)].filter((m) => m[1].includes('rounded-[5px]'))).toHaveLength(3)
  })
})

