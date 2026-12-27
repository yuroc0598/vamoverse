import { readFileSync } from 'node:fs'
import postcss, { type Rule } from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../../tailwind.config'

const MD = '(min-width: 768px)'
const BELOW_MD = 'not all and (min-width: 768px)'
const CONTENT = readFileSync('src/components/calendar-list/calendar-content.tsx', 'utf8')
  + readFileSync('src/components/calendar-day/date-nav.tsx', 'utf8')
  + readFileSync('src/components/calendar-day/collapse-controls.tsx', 'utf8')
const COLLAPSE = readFileSync('src/components/calendar-day/collapse-controls.tsx', 'utf8')

const escape = (cls: string) => cls.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)

async function emitted() {
  const result = await postcss([tailwindcss({ ...config, content: [{ raw: CONTENT, extension: 'tsx' }] })]).process('@tailwind utilities;', { from: undefined })
  const rules: { selector: string; media: string | null; decls: Record<string, string> }[] = []
  result.root.walkRules((rule: Rule) => {
    let media: string | null = null
    for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type === 'atrule' && (parent as unknown as { name: string }).name === 'media') {
        const params = (parent as unknown as { params: string }).params
        if (params === MD || params === BELOW_MD) media = params
      }
    }
    const decls: Record<string, string> = {}
    rule.walkDecls((d) => { decls[d.prop] = d.important ? `${d.value} !important` : d.value })
    for (const selector of rule.selectors) rules.push({ selector, media, decls })
  })
  return rules
}

const find = (rules: Awaited<ReturnType<typeof emitted>>, cls: string) => rules.filter((r) => r.selector === `.${escape(cls)}` || r.selector.startsWith(`.${escape(cls)} `) || r.selector.startsWith(`.${escape(cls)}:`) || r.selector.startsWith(`.${escape(cls)}>`))

describe('small-phone calendar controls compact below md only, leaving wider screens untouched (23)', () => {
  const COMPACT = ['max-md:gap-1.5', 'max-md:text-base', 'max-md:min-h-10', 'max-md:hidden']

  it('emits every compact class only below md', async () => {
    const rules = await emitted()
    for (const cls of COMPACT) {
      const hits = find(rules, cls)
      expect(hits.length, cls).toBeGreaterThan(0)
      for (const hit of hits) expect(hit.media, cls).toBe(BELOW_MD)
    }
  })

  it('shrinks the day strip and the nav title the mapping calls for', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => find(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    expect(decl('max-md:min-h-10', 'min-height')).toBe('2.5rem')
    expect(decl('max-md:gap-1.5', 'gap')).toBe('0.375rem')
    expect(decl('max-md:text-base', 'font-size')).toBe('1rem')
  })

  it('the nav arrows stay 44 px circles and the strip words stay 11 px on every screen', () => {
    expect(CONTENT).toContain('h-11 w-11')
    expect(CONTENT).not.toContain('max-md:w-')
    expect(CONTENT).toContain('text-[11px]')
    expect(CONTENT).not.toContain('max-md:text-sm')
  })

  it('collapses the secondary controls on scroll while the date nav stays outside the collapsed wrapper', () => {
    expect(COLLAPSE).toContain('window.scrollY > 96')
    expect(COLLAPSE).toContain("{ passive: true }")
    expect(COLLAPSE).toContain('removeEventListener')
    expect(COLLAPSE).toContain("scrolled && 'max-md:hidden'")
    expect(CONTENT).toContain("<CollapseSecondary>{frame.tabs}{chips}</CollapseSecondary>")
    expect(CONTENT).toContain('<>{frame.tabs}<CollapseSecondary>{chips}</CollapseSecondary></>')
    expect(CONTENT).toContain('{nav}</>')
    expect(CONTENT).toContain('>Today</Link>')
  })
})
