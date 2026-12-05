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
