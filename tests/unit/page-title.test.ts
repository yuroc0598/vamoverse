import { readFileSync } from 'node:fs'
import postcss, { type Rule } from 'postcss'
import tailwindcss from 'tailwindcss'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PAGE_TITLE, PageTitle } from '@/components/page-title'
import { PageHeader } from '@/components/page'
import config from '../../tailwind.config'

const read = (path: string) => readFileSync(path, 'utf8')
const RAMP = 'clamp(1.5rem,3.4vw,2.15rem)'
const SURFACES = ['src/components/calendar-card.tsx', 'src/components/find/find-screen.tsx', 'src/app/(app)/messages/page.tsx', 'src/app/(app)/money/page.tsx']

async function emitted() {
  const result = await postcss([tailwindcss({ ...config, content: [{ raw: read('src/components/page-title.tsx'), extension: 'tsx' }] })]).process('@tailwind utilities;', { from: undefined })
  const rules: { selector: string; media: boolean; decls: Record<string, string> }[] = []
  result.root.walkRules((rule: Rule) => {
    const decls: Record<string, string> = {}
    rule.walkDecls((d) => { decls[d.prop] = d.value })
    const media = rule.parent?.type === 'atrule'
    for (const selector of rule.selectors) rules.push({ selector, media, decls })
  })
  return rules
}

describe('the one shared page-title token', () => {
  it('is the frozen r4 After large-title ramp: clamp(1.5rem, 3.4vw, 2.15rem), weight 760, line-height 1.12, tracking -.045em', () => {
    const frozen = read('mocks/spec/index.html')
    const rule = frozen.split('\n').find((l) => l.startsWith('[data-pb-look=after] #stage[data-pb-screen]:not([data-pb-screen=detail],[data-pb-screen=thread]) .hd .t b{'))
    expect(rule).toBeDefined()
    expect(rule).toContain('font-size:clamp(1.50rem,3.4vw,2.15rem)')
    expect(rule).toContain('line-height:1.12')
    expect(rule).toContain('letter-spacing:-.045em')
    expect(rule).toContain('font-weight:760')
    expect(rule).toContain('text-transform:none')
    expect(PAGE_TITLE).toBe(`text-[${RAMP}] font-[760] leading-[1.12] tracking-[-0.045em]`)
  })

  it('resolves to 24px on a 390px phone and 34.4px at 1024px with a 16px root, with no md split', () => {
    const resolve = (viewport: number) => Math.min(Math.max(1.5 * 16, 0.034 * viewport), 2.15 * 16)
    expect(resolve(390)).toBe(24)
    expect(resolve(1024)).toBeCloseTo(34.4, 1)
    expect(resolve(1440)).toBeCloseTo(34.4, 1)
    expect(PAGE_TITLE).not.toMatch(/(?:^|\s)(?:max-)?(?:sm|md|lg|xl):/)
  })

  it('renders an h1 with the token, adds only layout classes beside it and keeps heading semantics', () => {
    const title = (props: { className?: string }, text: ReactNode) => renderToStaticMarkup(createElement(PageTitle as (p: { className?: string; children: ReactNode }) => ReturnType<typeof PageTitle>, props as { className?: string; children: ReactNode }, text))
    expect(title({ className: 'min-w-0' }, 'Money')).toBe(`<h1 class="${PAGE_TITLE} min-w-0">Money</h1>`)
    expect(title({}, 'Find')).toBe(`<h1 class="${PAGE_TITLE}">Find</h1>`)
  })

  it('is emitted by Tailwind from the shared file alone, as one rule per property and with no media condition', async () => {
    const rules = await emitted()
    const withDecl = (prop: string) => rules.filter((r) => r.decls[prop] !== undefined)
    const only = (prop: string, value: string) => {
      const hits = withDecl(prop)
      expect(hits.length, prop).toBe(1)
      expect(hits[0].decls[prop], prop).toBe(value)
      expect(hits[0].media, prop).toBe(false)
      expect(hits[0].selector.startsWith('.'), prop).toBe(true)
    }
    only('font-size', 'clamp(1.5rem, 3.4vw, 2.15rem)')
    only('font-weight', '760')
    only('line-height', '1.12')
    only('letter-spacing', '-0.045em')
    expect(rules.length).toBe(4)
  })
})

describe('the four top-level surfaces consume it and nothing else changes', () => {
  it('Calendar, Find, Chat List and non-report Money use PageTitle and carry no copy of the ramp or the old Money branch', () => {
    for (const file of SURFACES) {
      const source = read(file)
      expect(source, file).toMatch(/<PageTitle\b/)
      expect(source, file).toContain("page-title'")
      expect(source.includes('font-[760]') && !file.includes('messages/page.tsx'), file).toBe(false)
    }
    const money = read('src/app/(app)/money/page.tsx')
    expect(money).toContain('<PageTitle className="min-w-0">{MONEY_PAGE_COPY.title}</PageTitle>')
    expect(money).not.toMatch(/text-\[17px\]|max-md:text-\[1\.5rem\]|max-md:font-\[760\]|truncate/)
    expect(read('src/components/calendar-card.tsx')).toContain('<PageTitle className="min-w-0">Calendar</PageTitle>')
    expect(read('src/components/find/find-screen.tsx')).toContain('<PageTitle>{C.title}</PageTitle>')
    expect(read('src/app/(app)/messages/page.tsx')).toContain('<PageTitle className="px-1">{ME_TABS_COPY.chat}</PageTitle>')
  })

  it('the Calendar PageHeader light branch takes the token and the default branch stays text-2xl font-bold', () => {
    expect(read('src/components/page.tsx')).toContain("<h1 className={light ? PAGE_TITLE : 'text-2xl font-bold'}>{title}</h1>")
    expect(renderToStaticMarkup(createElement(PageHeader, { title: 'Calendar', light: true }))).toContain(`<h1 class="${PAGE_TITLE}">Calendar</h1>`)
    expect(renderToStaticMarkup(createElement(PageHeader, { title: 'Camps' }))).toContain('<h1 class="text-2xl font-bold">Camps</h1>')
  })

  it('every excluded heading keeps its own style: nested Requests, Me, Family hub, SubHeader, Gap, thread, detail and Settings titles, and the Money report title', () => {
    const messages = read('src/app/(app)/messages/page.tsx')
    expect(messages).toContain(`<h1 className="px-1 text-[${RAMP}] font-[760] leading-[1.12] tracking-[-0.045em]">{CHAT_LIST_COPY.requests}</h1>`)
    expect((messages.match(/<h1\b/g) ?? []).length).toBe(1)
    expect(read('src/app/(app)/me/page.tsx')).toContain(`<h1 className="px-1 pb-1.5 text-[${RAMP}] font-[760] leading-[1.12] tracking-[-0.045em]">`)
    expect(read('src/app/(app)/settings/family/family-hub.tsx')).toContain(`<h1 className="px-1 text-[${RAMP}] font-[760] leading-[1.12] tracking-[-0.045em]">{title}</h1>`)
    const hub = read('src/components/hub-rows.tsx')
    expect(hub).toContain(`<h1 className="px-1 text-[${RAMP}] font-[760] leading-[1.12] tracking-[-0.045em]">{title}</h1>`)
    expect(hub).toContain('<h1 className="min-w-0 truncate text-[17px] font-bold leading-tight">{title}</h1>')
    expect(read('src/app/(app)/calendar/gap/gap-header.tsx')).toContain('max-md:truncate max-md:text-[17px] md:px-1 md:text-2xl')
    expect(read('src/app/(app)/messages/[id]/page.tsx')).toContain('text-[clamp(1.12rem,2.3vw,1.5rem)] font-[760] leading-tight tracking-[-0.02em]')
    expect(read('src/app/(app)/messages/[id]/settings/page.tsx')).toContain('<h1 className="text-3xl font-bold">{THREAD_COPY.settings}</h1>')
    expect(read('src/app/(app)/money/page.tsx')).toContain('{report ? <PageHeader title={MONEY_PAGE_COPY.title} /> : (')
    expect(read('src/components/page-title.tsx')).not.toContain('use client')
  })

  it('no other file imports the shared title, so unrelated titles cannot pick it up by accident', async () => {
    const { readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const users: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx?$/.test(name) && /page-title'/.test(read(path))) users.push(path)
      }
    }
    walk('src')
    expect(users.sort()).toEqual(['src/app/(app)/messages/page.tsx', 'src/app/(app)/money/page.tsx', 'src/components/calendar-card.tsx', 'src/components/find/find-screen.tsx', 'src/components/page.tsx'].sort())
  })
})
