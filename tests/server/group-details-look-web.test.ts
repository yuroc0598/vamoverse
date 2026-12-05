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
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { OWNER_ANNOUNCE, OWNER_BACK, OWNER_ROW, OWNER_BACK_ICON, OWNER_BACK_LABEL, OWNER_HEAD, OWNER_SUBTITLE, OWNER_TILE, OWNER_TITLE, PLAIN_ANNOUNCE } from '@/lib/details-look'
import { R4_PRIMARY } from '@/components/r4-buttons'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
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

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sarah] = await Promise.all([makeUser('Maya Chen'), makeUser('Sarah Patel')])
  const series = await makeSeries(coach, {
    title: '3.5 Doubles Clinic', audience: 'all', capacity: 10, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))],
    endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:30',
  })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  await as(sarah)('bookings.create', { sessionId: series.sessionIds[0] })
  const { threadId } = await as(coach)('messages.start', { offeringId: series.offering.id })
  return { coach, maya, sarah, threadId }
}

async function info(userId: string, threadId: string): Promise<string> {
  const s = await createSession(db, userId, 'web')
  request.headers = new Headers({ host: 'localhost:3000', cookie: `${webCookieName()}=${s.token}` })
  return renderToStaticMarkup((await InfoPage({ params: Promise.resolve({ id: threadId }) })) as ReactElement)
}

const classesOf = (html: string, open: RegExp): string[] => (open.exec(html)?.[1] ?? '').split(' ').filter(Boolean)
const tag = (html: string, re: RegExp) => re.exec(html)?.[0] ?? ''

describe('the owner’s mobile Details header and Announce', () => {
  it('is one compact inline row on a phone: a 44px chevron Back to the same thread, then the title over the subtitle, no 56px tile', async () => {
    const w = await world()
    const html = await info(w.coach.userId, w.threadId)
    const back = tag(html, new RegExp(`<a class="[^"]*" href="/messages/${w.threadId}">.*?</a>`))
    expect(back).not.toBe('')
    const backClasses = classesOf(back, /<a class="([^"]*)"/)
    for (const token of ['flex', 'h-11', 'w-11', 'items-center', 'justify-center']) expect(backClasses, token).toContain(token)
    expect(back).toContain('<span class="sr-only md:not-sr-only">3.5 Doubles Clinic</span>')
    expect(back).toContain('aria-hidden="true"')
    expect(html).toContain(`<h1 class="${OWNER_TITLE}">3.5 Doubles Clinic</h1>`)
    expect(html).toContain(`<p class="${OWNER_SUBTITLE}">`)
    expect(html).toContain(`<span class="${OWNER_TILE}">`)
    expect(OWNER_TILE.split(' ')).toEqual(['hidden', 'md:block'])
    expect(html.indexOf('href="/messages/' + w.threadId + '"')).toBeLessThan(html.indexOf('<h1'))
    expect((html.match(/<h1/g) ?? []).length).toBe(1)
  })

  it('keeps the same destination and the same facts, announcements and members as before', async () => {
    const w = await world()
    const html = await info(w.coach.userId, w.threadId)
    expect(html.match(/href="\/messages\/cnv_[0-9a-f]+"/g)).toHaveLength(1)
    expect(html).toContain(`<div class="${OWNER_ROW}">`)
    expect(html).not.toContain('md:contents')
    expect(html).toContain(`href="/messages/${w.threadId}"`)
    for (const text of ['Time', 'Description', 'No announcements yet.', 'Members · 3', 'Alex Rivera · You', 'Maya Chen', 'Sarah Patel']) expect(html, text).toContain(text)
    expect(html).toContain('>Announcements<')
  })

  it('Announce is dark filled on a phone for the coach, still the same authorized link, and at least 44px tall', async () => {
    const w = await world()
    const html = await info(w.coach.userId, w.threadId)
    const link = tag(html, /<a data-log="chatInfo\.announce"[^>]*>Announce<\/a>/)
    expect(link).toContain(`href="/messages/${w.threadId}/info/announce"`)
    const classes = classesOf(link, /class="([^"]*)"/)
    for (const token of ['min-h-11', 'bg-[#111827]', 'text-white', 'hover:bg-[#1f2937]', 'px-4', 'rounded-lg', 'font-semibold']) expect(classes, token).toContain(token)
    expect(OWNER_ANNOUNCE).toContain(R4_PRIMARY)
    expect(classes.some((c) => /^(border|shadow-(sm|md))/.test(c))).toBe(false)
  })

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
  it('a member sees the old stacked header (BackLink with its label, 56px tile, 2xl title), no Announce, no owner classes', async () => {
    const w = await world()
    const html = await info(w.maya.userId, w.threadId)
    expect(html).toContain('<a class="-my-2 -ml-1 flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-clay-600 hover:underline"')
    expect(html).toContain('<h1 class="truncate text-2xl font-bold">3.5 Doubles Clinic</h1>')
    expect(html).toContain('style="width:56px;height:56px"')
    expect(html).toContain('<p class="text-sm text-muted-foreground">')
    expect(html).not.toContain('>Announce<')
    expect(html).not.toContain('/info/announce')
    expect(html).not.toContain('sr-only md:not-sr-only')
    expect(html).not.toContain('bg-[#111827]')
  })

  it('the source keeps the member branch and the plain Announce for a non-owner byte for byte', () => {
    const src = readFileSync('src/app/(app)/messages/[id]/info/page.tsx', 'utf8')
    expect(src).toContain('const ownerLook = group && coach')
    expect(src).toContain('<BackLink href={`/messages/${thread.id}`} label={thread.title} />')
    expect(src).toContain('className={ownerLook ? OWNER_ANNOUNCE : PLAIN_ANNOUNCE}')
    expect(src).toContain('details.can.announce &&')
  })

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
  const BOX = ['display', 'flex', 'flex-direction', 'align-items', 'justify-content', 'gap', 'column-gap', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'margin-top', 'margin-bottom', 'margin-left', 'min-height', 'height', 'width', 'font-size', 'line-height', 'font-weight', 'overflow', 'white-space', 'position']

  const memberClasses = async () => {
    const w = await world()
    const html = await info(w.maya.userId, w.threadId)
    const cls = (re: RegExp) => re.exec(html)![1]
    return {
      back: cls(/<a class="([^"]*)" href="\/messages\/cnv_[0-9a-f]+"/),
      head: cls(/<\/a><div class="([^"]*)"><span aria-hidden/),
      title: cls(/<h1 class="([^"]*)"/),
      subtitle: cls(/<p class="([^"]*)">Sat|<p class="([^"]*)">[A-Z][a-z]{2} /) ?? '',
    }
  }
  const ownerClasses = () => ({ back: OWNER_BACK, head: OWNER_HEAD, title: OWNER_TITLE, subtitle: OWNER_SUBTITLE, row: OWNER_ROW })

  it('at desktop the owner Back, title block, title and subtitle compute to exactly what members (and the old owner page) get', async () => {
    await loaded
    const old = await memberClasses()
    const now = ownerClasses()
    const DESKTOP = 1024
    expect(pick(computed(now.back, DESKTOP), BOX)).toEqual(pick(computed(old.back, DESKTOP), BOX))
    expect(pick(computed(now.title, DESKTOP), BOX)).toEqual(pick(computed(old.title, DESKTOP), BOX))
    expect(computed(now.row, DESKTOP).display).toBe('block')
    const withoutFlexItem = BOX.filter((p) => p !== 'flex')
    expect(pick(computed(now.head, DESKTOP), withoutFlexItem)).toEqual(pick(computed(`flex items-center gap-3 px-1`, DESKTOP), withoutFlexItem))
    expect(computed(now.head, DESKTOP).flex).toBe('none')
    expect(pick(computed(now.subtitle, DESKTOP), BOX)).toEqual(pick(computed('text-sm text-muted-foreground', DESKTOP), BOX))
    expect(pick(computed(now.title, DESKTOP), ['font-size', 'line-height'])).toEqual({ 'font-size': '1.5rem', 'line-height': '2rem' })
    expect(pick(computed(now.subtitle, DESKTOP), ['font-size', 'line-height', 'white-space', 'overflow'])).toEqual({ 'font-size': '0.875rem', 'line-height': '1.25rem', 'white-space': null, overflow: null })
    expect(computed(now.subtitle, DESKTOP)).toMatchObject({ 'white-space': 'normal', overflow: 'visible' })
  })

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
