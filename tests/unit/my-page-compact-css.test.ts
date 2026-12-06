import { readFileSync } from 'node:fs'
import postcss, { type Rule } from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../../tailwind.config'

const MD = '(min-width: 768px)'
const BELOW_MD = 'not all and (min-width: 768px)'
const PAGE = 'src/app/(app)/me/my-page/page.tsx'

const escape = (cls: string) => cls.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)

async function emitted() {
  const result = await postcss([tailwindcss({ ...config, content: [{ raw: readFileSync(PAGE, 'utf8'), extension: 'tsx' }] })]).process('@tailwind utilities;', { from: undefined })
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

describe('the compact My page mobile classes shared by the parent and the player, as emitted by Tailwind', () => {
  const COMPACT = ['max-md:px-0', 'max-md:!h-[60px]', 'max-md:!w-[60px]', 'max-md:text-base', 'max-md:font-bold', 'max-md:leading-tight', 'max-md:tracking-normal', 'max-md:text-[15px]', 'max-md:h-12',
    'max-md:[&_h1]:text-[17px]', 'max-md:[&_h1]:font-bold', 'max-md:[&_h1]:leading-tight', 'max-md:[&_h1]:tracking-normal']

  it('emits every compact class only below md, so desktop is untouched', async () => {
    const rules = await emitted()
    for (const cls of COMPACT) {
      const hits = find(rules, cls)
      expect(hits.length, cls).toBeGreaterThan(0)
      for (const hit of hits) expect(hit.media, cls).toBe(BELOW_MD)
    }
  })

  it('sets the player and parent sizes the mapping calls for: 60px portrait, 16px name, 15px handle and role, 48px actions, 17px title, no side gutter', async () => {
    const rules = await emitted()
    const decl = (cls: string, prop: string) => find(rules, cls).find((r) => r.decls[prop] !== undefined)?.decls[prop]
    expect(decl('max-md:!h-[60px]', 'height')).toBe('60px !important')
    expect(decl('max-md:!w-[60px]', 'width')).toBe('60px !important')
    expect(decl('max-md:text-base', 'font-size')).toBe('1rem')
    expect(decl('max-md:text-[15px]', 'font-size')).toBe('15px')
    expect(decl('max-md:h-12', 'height')).toBe('3rem')
    expect(decl('max-md:px-0', 'padding-left')).toBe('0px')
    expect(decl('max-md:[&_h1]:text-[17px]', 'font-size')).toBe('17px')
  })

  it('applies the 48px height to both actions, and the page source gates the whole treatment on the parent or player role, never on the unknown role', () => {
    const source = readFileSync(PAGE, 'utf8')
    expect(source).toContain("const compact = role === 'parent' || role === 'player'")
    expect((source.match(/compact && 'max-md:h-12'/g) ?? []).length).toBe(2)
    expect(source).toContain("className={cn(outlined, compact && 'max-md:h-12')} data-log=\"myPage.startCoaching\"")
    expect(source).toContain("className={cn(outlined, compact && 'max-md:h-12')} data-log=\"myPage.edit\"")
    expect(source).toContain('startCoachingEligible(actor) && <Link href={START_COACHING_FROM_MY_PAGE}')
    expect(source).not.toContain("role === 'player')")
    expect(source).not.toMatch(/\bparent\b\s*&&|\bparent\s*\?/)
  })

  it('keeps the base sizes the desktop uses: 44px actions, 72px portrait, the clamp name, and the 14px rating line without any max-md class', () => {
    const source = readFileSync(PAGE, 'utf8')
    expect(source).toContain("'flex h-11 w-full items-center justify-center rounded-lg")
    expect(source).toContain('size={72}')
    expect(source).toContain('text-[clamp(1.28rem,3.1vw,1.7rem)]')
    expect(source).toContain('{rating && <p className={small}>{rating}</p>}')
    expect(source).toContain("const small = 'text-sm text-muted-foreground'")
  })
})
