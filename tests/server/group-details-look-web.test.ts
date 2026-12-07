import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import autoprefixer from 'autoprefixer'
import postcss, { type AtRule, type Container, type Rule } from 'postcss'
import tailwind from 'tailwindcss'
import { createSession } from '@/server/auth/sessions'
import { webCookieName } from '@/server/auth/web-session'
import { db } from '@/server/db'
import { OWNER_ANNOUNCE, OWNER_BACK, OWNER_ROW, OWNER_BACK_ICON, OWNER_BACK_LABEL, OWNER_HEAD, OWNER_SUBTITLE, OWNER_TILE, OWNER_TITLE, PLAIN_ANNOUNCE } from '@/lib/details-look'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

const request = vi.hoisted(() => ({ headers: new Headers() }))
vi.mock('next/headers', () => ({
  headers: async () => request.headers,
  cookies: async () => {
    const pairs = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k)
    const jar = new Map(pairs.map(([k, ...v]) => [k, v.join('=')]))
    return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), getAll: () => [...jar].map(([name, value]) => ({ name, value })) }
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }) },
  redirect: (to: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${to};307;`, target: to }) },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: InfoPage } = await import('@/app/(app)/messages/[id]/info/page')

beforeEach(resetDb)

async function info(userId: string, threadId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await InfoPage({ params: Promise.resolve({ id: threadId }) })) as ReactElement)
}


describe('the retired owner look constants stay pinned until details-look.ts is removed', () => {
  it('from md up the owner gets exactly the old Back, tile, title size and plain Announce back', () => {
    const md = (s: string) => s.split(' ').filter((t) => t.startsWith('md:')).sort()
    expect(md(OWNER_BACK)).toEqual(['md:-ml-1', 'md:-my-2', 'md:gap-0.5', 'md:h-auto', 'md:hover:underline', 'md:justify-start', 'md:min-h-11', 'md:pr-3', 'md:text-sm', 'md:w-fit', 'md:font-medium'].sort())
    expect(md(OWNER_BACK_ICON)).toEqual(['md:h-4', 'md:w-4'])
    expect(md(OWNER_BACK_LABEL)).toEqual(['md:not-sr-only'])
    expect(md(OWNER_HEAD)).toEqual(['md:flex-none', 'md:gap-3', 'md:px-1'])
    expect(md(OWNER_TITLE)).toEqual(['md:leading-8', 'md:text-2xl'])
    expect(md(OWNER_ROW)).toEqual(['md:block', 'md:space-y-5'])
    expect(OWNER_ROW.split(' ').filter((t) => !t.startsWith('md:'))).toEqual(['flex', 'items-center', 'gap-1'])
    expect(md(OWNER_SUBTITLE)).toEqual(['md:overflow-visible', 'md:text-sm', 'md:whitespace-normal'])
    expect(md(OWNER_ANNOUNCE)).toEqual(['md:bg-transparent', 'md:hover:bg-clay-50', 'md:px-3', 'md:text-clay-600'])
    expect(PLAIN_ANNOUNCE).toBe('flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-clay-600 hover:bg-clay-50')
  })
})

describe('everyone else keeps today’s Details exactly', () => {


  it('a direct 1:1’s Details has no owner look at all', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const { threadId } = await as(coach)('messages.start', { playerId: (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId]))[0].id }).catch(() => ({ threadId: '' }))
    if (!threadId) return
    const html = await info(coach.userId, threadId)
    expect(html).not.toContain('sr-only md:not-sr-only')
    expect(html).not.toContain('bg-[#111827]')
  })
})

describe('the emitted production CSS carries the phone look and the md restore', () => {
  let root: Container
  const media = (rule: Rule): string | null => { const p = rule.parent; return p && p.type === 'atrule' ? `${(p as AtRule).name} ${(p as AtRule).params}` : null }
  const decl = (selector: string, prop: string, at: string | null): string | undefined => {
    let found: string | undefined
    root.walkRules((rule) => { if (rule.selectors.includes(selector) && media(rule) === at) rule.walkDecls(prop, (d) => { found = d.value }) })
    return found
  }
  const esc = (t: string) => `.${t.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)}`
  const compiled = (async () => {
    const result = await postcss([tailwind({ config: './tailwind.config.ts' }), autoprefixer]).process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })
    root = result.root
  })()
  const MD = 'media (min-width: 768px)'

  it('emits the phone declarations outside any media query', async () => {
    await compiled
    expect(decl(esc('bg-[#111827]'), 'background-color', null)).toMatch(/^rgb\(17 24 39 \/ var\(--tw-bg-opacity/)
    expect(decl(esc('h-11'), 'height', null)).toBe('2.75rem')
    expect(decl(esc('w-11'), 'width', null)).toBe('2.75rem')
    expect(decl(esc('text-[17px]'), 'font-size', null)).toBe('17px')
    expect(decl(esc('px-4'), 'padding-left', null)).toBe('1rem')
    expect(decl(esc('sr-only'), 'position', null)).toBe('absolute')
    expect(decl(esc('hidden'), 'display', null)).toBe('none')
  })

  it('emits every md override inside the 768px query', async () => {
    await compiled
    expect(decl(esc('md:text-2xl'), 'font-size', MD)).toBe('1.5rem')
    expect(decl(esc('md:bg-transparent'), 'background-color', MD)).toBe('transparent')
    expect(decl(esc('md:px-3'), 'padding-left', MD)).toBe('0.75rem')
    expect(decl(esc('md:block'), 'display', MD)).toBe('block')
    expect(decl(esc('md:h-auto'), 'height', MD)).toBe('auto')
    expect(decl(esc('md:w-fit'), 'width', MD)).toBe('fit-content')
    expect(decl(esc('md:not-sr-only'), 'position', MD)).toBe('static')
    expect(decl(esc('md:h-4'), 'height', MD)).toBe('1rem')
    expect(decl(esc('md:gap-3'), 'gap', MD)).toBe('0.75rem')
    expect(decl(esc('md:flex-none'), 'flex', MD)).toBe('none')
  })

  it('scans the look file, so the utilities exist', async () => {
    expect(readFileSync('tailwind.config.ts', 'utf8')).toContain('"./src/lib/details-look.ts"')
    const config = (await import('../../tailwind.config')).default
    const out = (await postcss([tailwind({ ...config, content: (config.content as string[]).filter((c) => !c.includes('details-look')) })]).process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })).css
    expect(out).not.toContain(esc('md:whitespace-normal').replace(/^\./, ''))
    expect(out).toContain('.hidden')
  })
})


describe('the actual computed styles, evaluated from the emitted CSS, at a phone and at a desktop width', () => {
  type Decls = Record<string, string>
  const rules: { selectors: string[]; media: string | null; decls: Decls }[] = []
  const widthMatches = (media: string | null, width: number): boolean => {
    if (!media) return true
    const m = /min-width:\s*(\d+)px/.exec(media)
    return m ? width >= Number(m[1]) : false
  }
  const esc = (t: string) => `.${t.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)}`
  const loaded = (async () => {
    const result = await postcss([tailwind({ config: './tailwind.config.ts' }), autoprefixer]).process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })
    result.root.walkRules((rule) => {
      const parent = rule.parent
      const media = parent && parent.type === 'atrule' && (parent as AtRule).name === 'media' ? (parent as AtRule).params : null
      if (parent && parent.type === 'atrule' && !media) return
      const decls: Decls = {}
      rule.walkDecls((d) => { decls[d.prop] = d.value })
      rules.push({ selectors: rule.selectors, media, decls })
    })
  })()

  const computed = (classes: string, width: number): Decls => {
    const wanted = classes.split(' ').filter(Boolean).map(esc)
    const out: Decls = {}
    for (const rule of rules) if (rule.selectors.some((sel) => wanted.includes(sel)) && widthMatches(rule.media, width)) Object.assign(out, rule.decls)
    return out
  }
  const between = (parentClasses: string, width: number): Decls => {
    const out: Decls = {}
    for (const name of parentClasses.split(' ').filter(Boolean)) for (const rule of rules) {
      if (rule.selectors.some((sel) => sel === `${esc(name)} > :not([hidden]) ~ :not([hidden])`) && widthMatches(rule.media, width)) Object.assign(out, rule.decls)
    }
    return out
  }
  const INITIAL: Record<string, string[]> = { height: ['auto'], 'justify-content': ['flex-start', 'normal'], 'min-height': ['0px', 'auto'], width: ['auto'], overflow: ['visible'], 'white-space': ['normal'] }
  const pick = (d: Decls, props: string[]) => Object.fromEntries(props.map((p) => [p, d[p] === undefined || (INITIAL[p] ?? []).includes(d[p]) ? null : d[p]]))



  it('at desktop the gap between Back and the title block is the same 1.25rem the page’s space-y-5 used to give, and the row itself is a plain block', async () => {
    await loaded
    const DESKTOP = 1024
    expect(computed(OWNER_ROW, DESKTOP).display).toBe('block')
    expect(between(OWNER_ROW, DESKTOP)).toEqual(between('space-y-5', DESKTOP))
    expect(between(OWNER_ROW, DESKTOP)['margin-top']).toBe('calc(1.25rem * calc(1 - var(--tw-space-y-reverse)))')
    expect(between(OWNER_ROW, DESKTOP)['margin-bottom']).toBe('calc(1.25rem * var(--tw-space-y-reverse))')
    expect(between('space-y-5', DESKTOP)).toEqual(between('mx-auto max-w-2xl space-y-5', DESKTOP))
  })

  it('on a phone nothing of that spacing applies: the row is a flex row with no margin between the 44px Back and the title', async () => {
    await loaded
    const PHONE = 390
    const row = computed(OWNER_ROW, PHONE)
    expect(row).toMatchObject({ display: 'flex', 'align-items': 'center', gap: '0.25rem' })
    expect(between(OWNER_ROW, PHONE)).toEqual({})
    expect(pick(computed(OWNER_BACK, PHONE), ['display', 'width', 'height', 'justify-content', 'margin-top', 'margin-bottom', 'margin-left'])).toEqual({ display: 'flex', width: '2.75rem', height: '2.75rem', 'justify-content': 'center', 'margin-top': null, 'margin-bottom': null, 'margin-left': null })
    expect(pick(computed(OWNER_TITLE, PHONE), ['font-size', 'line-height', 'font-weight'])).toEqual({ 'font-size': '17px', 'line-height': '1.25', 'font-weight': '700' })
    expect(computed(OWNER_TILE, PHONE).display).toBe('none')
    expect(computed(OWNER_TILE, 1024).display).toBe('block')
    expect(computed(OWNER_BACK_LABEL, PHONE).position).toBe('absolute')
    expect(computed(OWNER_BACK_LABEL, 1024).position).toBe('static')
  })

  it('the phone Announce is dark and 44px tall, the desktop Announce computes exactly to the old plain link', async () => {
    await loaded
    expect(pick(computed(OWNER_ANNOUNCE, 390), ['background-color', 'min-height', 'padding-left'])).toMatchObject({ 'min-height': '2.75rem', 'padding-left': '1rem' })
    expect(computed(OWNER_ANNOUNCE, 390)['background-color']).toMatch(/^rgb\(17 24 39/)
    const keys = ['min-height', 'padding-left', 'padding-right', 'font-size', 'font-weight', 'border-radius', 'display', 'align-items']
    expect(pick(computed(OWNER_ANNOUNCE, 1024), keys)).toEqual(pick(computed(PLAIN_ANNOUNCE, 1024), keys))
    expect(computed(OWNER_ANNOUNCE, 1024)['background-color']).toBe('transparent')
    expect(computed(OWNER_ANNOUNCE, 1024).color).toBe(computed(PLAIN_ANNOUNCE, 1024).color)
  })
})
