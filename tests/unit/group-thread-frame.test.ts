import { readFileSync } from 'fs'
import autoprefixer from 'autoprefixer'
import postcss, { type AtRule, type Container, type Rule } from 'postcss'
import tailwind from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import { DIRECT_FRAME, EP_THREAD_FRAME, EP_THREAD_SHEET, GROUP_FRAME } from '@/lib/thread-frame'
import { EP } from '@/components/emerald/styles'
import { observeTabBarHeight, TAB_BAR_HEIGHT_VAR } from '@/lib/tab-bar-height'

interface Env { vh: number; safeT: number; safeB: number }

const css = readFileSync('src/app/globals.css', 'utf8')
const rootBlock = /:root\s*\{([^}]*)\}/g
const VARS: Record<string, string> = {}
for (const block of css.matchAll(rootBlock)) for (const m of block[1].matchAll(/(--[a-z-]+):\s*([^;]+);/g)) VARS[m[1]] = m[2].trim()

function calc(expr: string, env: Env, measured?: number): number {
  let i = 0
  const peek = () => { while (expr[i] === ' ') i++; return expr[i] }
  const number = (): number | null => {
    const m = /^(\d*\.?\d+)(px|rem|dvh|vh)?/.exec(expr.slice(i))
    if (!m) return null
    i += m[0].length
    const unit = m[2] ?? ''
    return Number(m[1]) * (unit === 'rem' ? 16 : unit === 'dvh' || unit === 'vh' ? env.vh / 100 : 1)
  }
  const raw = () => { const end = expr.indexOf(')', i); const out = expr.slice(i, end); i = end + 1; return out }
  const factor = (): number => {
    peek()
    const n = number()
    if (n !== null) return n
    if (expr.startsWith('calc(', i)) { i += 5; const v = sum(); peek(); i++; return v }
    if (expr.startsWith('max(', i)) { i += 4; const a = sum(); peek(); i++; const b = sum(); peek(); i++; return Math.max(a, b) }
    if (expr.startsWith('env(', i)) { i += 4; const name = raw(); if (name === 'safe-area-inset-top') return env.safeT; if (name === 'safe-area-inset-bottom') return env.safeB; throw new Error(name) }
    if (expr.startsWith('var(', i)) {
      i += 4
      const name = raw()
      if (name === TAB_BAR_HEIGHT_VAR && measured !== undefined) return measured
      if (!(name in VARS)) throw new Error(`unknown ${name}`)
      return calc(VARS[name], env, measured)
    }
    if (peek() === '(') { i++; const v = sum(); peek(); i++; return v }
    throw new Error(`cannot read ${expr.slice(i)}`)
  }
  const product = (): number => {
    let v = factor()
    for (;;) { const c = peek(); if (c === '*') { i++; v *= factor() } else if (c === '/') { i++; v /= factor() } else return v }
  }
  const sum = (): number => {
    let v = product()
    for (;;) { const c = peek(); if (c === '+') { i++; v += product() } else if (c === '-') { i++; v -= product() } else return v }
  }
  const out = sum()
  peek()
  if (i < expr.length) throw new Error(`trailing ${expr.slice(i)}`)
  return out
}

const arbitrary = (frame: string, prefix: string): string | null => {
  const token = frame.split(' ').find((t) => t.startsWith(`${prefix}[`))
  return token ? token.slice(prefix.length + 1, -1) : null
}

function boxes(frame: string, env: Env, navHeight: number) {
  const padTop = calc('var(--shell-pad-top)', env)
  const padBottom = calc('var(--shell-pad-bottom)', env)
  const height = calc(arbitrary(frame, 'h-')!, env, navHeight)
  const negative = arbitrary(frame, '-mb-')
  const marginBottom = negative ? -calc(negative, env, navHeight) : 0
  const bottom = padTop + height
  const navTop = env.vh - navHeight
  return { top: padTop, height, bottom, navTop, band: navTop - bottom, document: padTop + height + marginBottom + padBottom }
}

const NOMINAL = (env: Env) => 1 + 6 + 44 + Math.max(6, env.safeB)

const SCENES: Env[] = [
  ...[568, 667, 844, 932].flatMap((vh) => [{ vh, safeT: 0, safeB: 0 }, { vh, safeT: 47, safeB: 34 }, { vh, safeT: 59, safeB: 34 }]),
]

describe('the shared shell geometry keeps today’s numbers', () => {
  it('has the mobile top and bottom reserve and the nominal tab bar as variables with exactly the old computed values', () => {
    for (const env of SCENES) {
      expect(calc('var(--shell-pad-top)', env)).toBe(16 + env.safeT)
      expect(calc('var(--shell-pad-bottom)', env)).toBe(112 + env.safeB)
      expect(calc('var(--tab-bar-height)', env)).toBe(NOMINAL(env))
    }
  })

  it('AppShell reads the same variables, adds no fixed tab bar height, and keeps the bar’s own padding and single border', () => {
    const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
    expect(shell).toContain('pb-[var(--shell-pad-bottom)] pt-[var(--shell-pad-top)] has-[[data-ep-page]]:overflow-x-clip has-[[data-ep-page]]:p-0 md:p-6 md:pb-6')
    const navAt = shell.indexOf('<nav className={EP.nav.bar}')
    expect(navAt).toBeGreaterThan(0)
    const nav = shell.slice(navAt, shell.indexOf('>', navAt))
    expect(nav).toContain('ref={tabBar}')
    expect(EP.nav.bar).toContain('border-t')
    expect(EP.nav.bar).toContain('pb-[max(12px,env(safe-area-inset-bottom))] pt-1.5')
    expect(EP.nav.bar).toContain('md:hidden')
    expect(EP.nav.bar).not.toMatch(/(^|\s)(h|min-h|max-h)-/)
  })
})

describe('the Direct frame now ends on the measured tab bar like Group, with the old 13rem calculation gone', () => {
  const OLD_DIRECT = 'mx-auto flex h-[calc(100dvh-13rem-env(safe-area-inset-bottom))] max-w-2xl flex-col md:h-[calc(100dvh-8rem)]'

  it('is the Group frame string, without the fixed 13rem height', () => {
    expect(DIRECT_FRAME).toBe(GROUP_FRAME)
    expect(DIRECT_FRAME).not.toMatch(/13rem|safe-area-inset-bottom/)
    expect(DIRECT_FRAME).toContain('h-[calc(100dvh-var(--shell-pad-top)-var(--tab-bar-height))]')
    expect(DIRECT_FRAME).toContain('-mb-[var(--shell-pad-bottom)]')
  })

  it('the old formula is still reproduced by the evaluator, so the numbers below are measured with the same ruler', () => {
    for (const env of SCENES) {
      const b = boxes(OLD_DIRECT, env, NOMINAL(env))
      expect(b.height).toBe(env.vh - 208 - env.safeB)
    }
    const env = { vh: 844, safeT: 0, safeB: 0 }
    const old = boxes(OLD_DIRECT, env, NOMINAL(env))
    expect([old.bottom, old.navTop, old.band]).toEqual([652, 787, 135])
  })

  it('leaves no band above the bar at any phone height or safe-area inset, with the nominal bar and with wrapped, tall or large-text bars', () => {
    for (const env of SCENES) {
      for (const navHeight of [NOMINAL(env), NOMINAL(env) + 14, NOMINAL(env) + 28, NOMINAL(env) + 60]) {
        const b = boxes(DIRECT_FRAME, env, navHeight)
        expect(b.band, JSON.stringify({ env, navHeight })).toBeCloseTo(0, 6)
        expect(b.height).toBeGreaterThan(0)
        expect(b.document).toBeLessThanOrEqual(env.vh)
      }
    }
  })

  it('moves the composer down by exactly the old 135px band, so the only gap left under the input is the form’s own 0.5rem padding', () => {
    const env = { vh: 844, safeT: 0, safeB: 0 }
    const bar = NOMINAL(env)
    const before = boxes(OLD_DIRECT, env, bar)
    const after = boxes(DIRECT_FRAME, env, bar)
    expect(after.bottom - before.bottom).toBe(before.band)
    expect(after.band).toBe(0)
    expect(calc('0.5rem', env)).toBe(8)
  })

  it('is mobile-only: from md up the Direct frame is the old Direct height with no margin, and the other frame tokens are unchanged', () => {
    const md = (frame: string) => frame.split(' ').filter((t) => t.startsWith('md:')).sort()
    expect(md(DIRECT_FRAME)).toEqual(['md:h-[calc(100dvh-8rem)]', 'md:mb-0'])
    expect(md(OLD_DIRECT)).toEqual(['md:h-[calc(100dvh-8rem)]'])
    const rest = (frame: string) => frame.split(' ').filter((t) => /^(mx-auto|flex|max-w-2xl|flex-col)$/.test(t))
    expect(rest(DIRECT_FRAME)).toEqual(rest(OLD_DIRECT))
  })
})

describe('the Group frame ends exactly on the tab bar', () => {
  it('has no band at any phone height or safe-area inset, with the nominal bar and with wrapped, tall or large-text bars', () => {
    for (const env of SCENES) {
      for (const navHeight of [NOMINAL(env), NOMINAL(env) + 14, NOMINAL(env) + 28, NOMINAL(env) + 60]) {
        const b = boxes(GROUP_FRAME, env, navHeight)
        expect(b.band, JSON.stringify({ env, navHeight })).toBeCloseTo(0, 6)
        expect(b.height).toBeGreaterThan(0)
        expect(b.top).toBe(16 + env.safeT)
      }
    }
  })

  it('never makes the page scroll: the document is at most the viewport tall once the generic bottom reserve is cancelled', () => {
    for (const env of SCENES) for (const navHeight of [NOMINAL(env), NOMINAL(env) + 28]) {
      const b = boxes(GROUP_FRAME, env, navHeight)
      expect(b.document, JSON.stringify({ env, navHeight })).toBeLessThanOrEqual(env.vh)
      expect(b.document).toBeCloseTo(env.vh - navHeight, 6)
    }
  })

  it('shows the 135px the CTO measured as exactly what the fix removes, measured against the old Direct string', () => {
    const OLD_DIRECT = 'mx-auto flex h-[calc(100dvh-13rem-env(safe-area-inset-bottom))] max-w-2xl flex-col md:h-[calc(100dvh-8rem)]'
    const env = { vh: 844, safeT: 0, safeB: 0 }
    const before = boxes(OLD_DIRECT, env, 57)
    const after = boxes(GROUP_FRAME, env, 57)
    expect(after.bottom - before.bottom).toBe(135)
    expect(after.band).toBe(0)
  })

  it('is mobile-only: from md up the Group frame is the old Direct height with no margin', () => {
    const md = (frame: string) => frame.split(' ').filter((t) => t.startsWith('md:')).sort()
    expect(md(GROUP_FRAME)).toEqual(['md:h-[calc(100dvh-8rem)]', 'md:mb-0'])
    expect(md(DIRECT_FRAME)).toEqual(md(GROUP_FRAME))
  })
})

describe('the thread page and its footer region', () => {
  const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')
  const conversation = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')

  it('mounts the thread through the Emerald frame, which takes its height from the tab bar variable', () => {
    expect(page).toContain('<div data-ep-page className={EP_THREAD_FRAME}>')
    expect(EP_THREAD_FRAME).toContain('h-[calc(100dvh-var(--tab-bar-height,62px))]')
    expect(EP_THREAD_FRAME).toContain('md:h-screen')
    expect(page).not.toMatch(/13rem|100dvh/)
  })

  it('the Group and Direct composers sit 8px above their edge on a phone and 12px again from md up, and the restricted and private-reply footers keep theirs', () => {
    expect(conversation).toContain('<form className="-mx-4 flex gap-2 border-t border-emerald-pearl-jade-mint/30 px-3 pb-2 pt-2 md:pb-3"')
    expect(conversation).not.toMatch(/group \? 'pb-2 md:pb-3' : 'pb-3'/)
    expect(conversation).toContain('<p className="mt-3 pb-3 text-center text-sm text-emerald-pearl-readable">{cantSend}</p>')
    expect(conversation).toContain('<div className="mt-3 space-y-2 pb-3 text-center">')
  })

  it('adds no second separator: none of the three footer containers has a border, and none is sticky or fixed, so the only line at the seam is the tab bar’s own', () => {
    const containers = [
      '<p className="mt-3 pb-3 text-center text-sm text-emerald-pearl-readable">{cantSend}</p>',
      '<div className="mt-3 space-y-2 pb-3 text-center">',
    ]
    for (const tag of containers) {
      expect(conversation).toContain(tag)
      expect(tag).not.toMatch(/border|sticky|fixed|absolute/)
    }
    const composerForm = '<form className="-mx-4 flex gap-2 border-t border-emerald-pearl-jade-mint/30 px-3 pb-2 pt-2 md:pb-3"'
    expect(conversation).toContain(composerForm)
    expect(composerForm).not.toMatch(/sticky|fixed|absolute/)
    expect(composerForm.match(/border/g)).toHaveLength(2)
    expect(EP.nav.bar).toContain('fixed inset-x-0 bottom-0 z-20 grid')
    expect(EP.nav.bar).toContain('border-t')
  })

  it('keeps the messages list the only scroller: it flexes inside the fixed-height frame', () => {
    expect(conversation).toContain('<ol className="flex-1 space-y-3 overflow-y-auto px-1 py-3" aria-live="polite">')
  })
})

describe('the tab bar height is measured from the real bar, never guessed', () => {
  const fakeRoot = () => { const set: Record<string, string> = {}; return { set, root: { style: { setProperty: (k: string, v: string) => { set[k] = v }, removeProperty: (k: string) => { delete set[k]; return '' } } } } }

  class FakeObserver {
    static last: FakeObserver | null = null
    disconnected = false
    target: unknown = null
    constructor(readonly callback: () => void) { FakeObserver.last = this }
    observe(target: unknown) { this.target = target }
    disconnect() { this.disconnected = true }
  }

  it('publishes the bar’s real height at once and again when the bar wraps or the text grows', () => {
    const { set, root } = fakeRoot()
    const bar = { height: 57, getBoundingClientRect() { return { height: this.height } } }
    const stop = observeTabBarHeight(bar, root, FakeObserver)
    expect(set[TAB_BAR_HEIGHT_VAR]).toBe('57px')
    expect(FakeObserver.last!.target).toBe(bar)
    bar.height = 85.5
    FakeObserver.last!.callback()
    expect(set[TAB_BAR_HEIGHT_VAR]).toBe('85.5px')
    bar.height = 57
    FakeObserver.last!.callback()
    expect(set[TAB_BAR_HEIGHT_VAR]).toBe('57px')
    stop()
    expect(FakeObserver.last!.disconnected).toBe(true)
    expect(set[TAB_BAR_HEIGHT_VAR]).toBeUndefined()
  })

  it('falls back to the stylesheet’s nominal bar when the bar is hidden, empty or not a number, and without an observer still measures once', () => {
    for (const height of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { set, root } = fakeRoot()
      set[TAB_BAR_HEIGHT_VAR] = '99px'
      observeTabBarHeight({ getBoundingClientRect: () => ({ height }) }, root, FakeObserver)
      expect(set[TAB_BAR_HEIGHT_VAR], String(height)).toBeUndefined()
    }
    const { set, root } = fakeRoot()
    const stop = observeTabBarHeight({ getBoundingClientRect: () => ({ height: 60 }) }, root)
    expect(set[TAB_BAR_HEIGHT_VAR]).toBe('60px')
    stop()
    expect(set[TAB_BAR_HEIGHT_VAR]).toBeUndefined()
  })

  it('does nothing without a bar', () => {
    const { set, root } = fakeRoot()
    observeTabBarHeight(null, root, FakeObserver)()
    expect(set).toEqual({})
  })

  it('the shell wires it in a layout effect on the real nav, only when ResizeObserver exists', () => {
    const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
    expect(shell).toContain("useLayoutEffect(() => observeTabBarHeight(tabBar.current, document.documentElement, typeof ResizeObserver === 'undefined' ? undefined : ResizeObserver), [])")
    expect(shell).toContain('<nav className={EP.nav.bar} ref={tabBar}')
  })
})

describe('the production CSS actually emitted by Tailwind carries both frames', () => {
  const escape = (token: string) => token.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`)
  let root: Container
  const rules = (selector: string): { rule: Rule; media: string | null }[] => {
    const out: { rule: Rule; media: string | null }[] = []
    root.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return
      const parent = rule.parent
      out.push({ rule, media: parent && parent.type === 'atrule' ? `${(parent as AtRule).name} ${(parent as AtRule).params}` : null })
    })
    return out
  }
  const declaration = (selector: string, prop: string, media: string | null): string | undefined => {
    for (const hit of rules(selector)) {
      if (hit.media !== media) continue
      let value: string | undefined
      hit.rule.walkDecls(prop, (d) => { value = d.value })
      if (value !== undefined) return value
    }
    return undefined
  }

  const compiled = (async () => {
    const source = readFileSync('src/app/globals.css', 'utf8')
    const result = await postcss([tailwind({ config: './tailwind.config.ts' }), autoprefixer]).process(source, { from: 'src/app/globals.css' })
    root = result.root
    return result.css
  })()

  it('scans the frame file, so every utility of both frames is emitted', async () => {
    const out = await compiled
    for (const frame of [GROUP_FRAME, DIRECT_FRAME]) for (const token of frame.split(' ')) {
      expect(out, token).toContain(`.${escape(token)}`)
    }
    expect(readFileSync('tailwind.config.ts', 'utf8')).toContain('"./src/lib/thread-frame.ts"')
  })

  it('emits the Group mobile height and negative bottom margin as plain declarations, outside any media query', async () => {
    await compiled
    expect(declaration(`.${escape('h-[calc(100dvh-var(--shell-pad-top)-var(--tab-bar-height))]')}`, 'height', null)).toBe('calc(100dvh - var(--shell-pad-top) - var(--tab-bar-height))')
    expect(declaration(`.${escape('-mb-[var(--shell-pad-bottom)]')}`, 'margin-bottom', null)).toBe('calc(var(--shell-pad-bottom) * -1)')
    expect(declaration(`.${escape('pb-2')}`, 'padding-bottom', null)).toBe('0.5rem')
  })

  it('emits the md-and-up overrides inside the 768px query: height back to 100dvh minus 8rem, no margin, 12px composer padding', async () => {
    await compiled
    const md = 'media (min-width: 768px)'
    expect(declaration(`.${escape('md:h-[calc(100dvh-8rem)]')}`, 'height', md)).toBe('calc(100dvh - 8rem)')
    expect(declaration(`.${escape('md:mb-0')}`, 'margin-bottom', md)).toBe('0px')
    expect(declaration(`.${escape('md:pb-3')}`, 'padding-bottom', md)).toBe('0.75rem')
  })

  it('emits the Direct frame as the Group frame: the measured-bar height and the negative bottom margin, and no longer the 13rem height', async () => {
    const out = await compiled
    for (const token of DIRECT_FRAME.split(' ')) expect(out, token).toContain(`.${escape(token)}`)
    expect(declaration(`.${escape('h-[calc(100dvh-var(--shell-pad-top)-var(--tab-bar-height))]')}`, 'height', null)).toBe('calc(100dvh - var(--shell-pad-top) - var(--tab-bar-height))')
    expect(declaration(`.${escape('-mb-[var(--shell-pad-bottom)]')}`, 'margin-bottom', null)).toBe('calc(var(--shell-pad-bottom) * -1)')
    expect(out).not.toContain(escape('h-[calc(100dvh-13rem-env(safe-area-inset-bottom))]'))
    expect(declaration(`.${escape('md:h-[calc(100dvh-8rem)]')}`, 'height', 'media (min-width: 768px)')).toBe('calc(100dvh - 8rem)')
    expect(declaration(`.${escape('md:mb-0')}`, 'margin-bottom', 'media (min-width: 768px)')).toBe('0px')
  })

  it('emits the shell variables on :root with their exact values', async () => {
    await compiled
    const root1 = rules(':root').map((h) => h.rule)
    const value = (name: string) => { let v: string | undefined; for (const r of root1) r.walkDecls(name, (d) => { v = d.value }); return v }
    expect(value('--shell-pad-top')).toBe('calc(1rem + env(safe-area-inset-top))')
    expect(value('--shell-pad-bottom')).toBe('calc(7rem + env(safe-area-inset-bottom))')
    expect(value('--tab-bar-height')).toBe('calc(3.1875rem + max(0.375rem, env(safe-area-inset-bottom)))')
  })

  it('without the config entry the Group utilities would not exist: compiling with the frame file removed drops them', async () => {
    const config = (await import('../../tailwind.config')).default
    const content = (config.content as string[]).filter((c) => !c.includes('thread-frame'))
    const out = (await postcss([tailwind({ ...config, content })]).process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })).css
    expect(out).not.toContain(escape('h-[calc(100dvh-var(--shell-pad-top)-var(--tab-bar-height))]'))
    expect(out).not.toContain(escape('-mb-[var(--shell-pad-bottom)]'))
  })
})

describe('the composer Send is the form’s one real submit control', () => {
  const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')

  it('is a submit button with its eligibility unchanged, so a click runs the form’s submit handler', () => {
    expect(source).toContain('<EpButton type="submit" surface="sheet" variant="primary" className="min-h-11 rounded-[8px] px-3 py-[7px] text-[13px]" disabled={sending || composing || unverified || !draft.trim()} data-log="chat.send">{C.send}</EpButton>')
    expect(source.match(/type="submit"/g)).toHaveLength(1)
    expect(source).toContain('onSubmit={(e) => {')
    expect(source).toContain("e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() }")
  })

  it('the shared button is a plain button unless a submit is asked for, and renders the submit type it is given', async () => {
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { EpButton } = await import('@/components/emerald/controls')
    expect(renderToStaticMarkup(createElement(EpButton, { surface: 'sheet' }, 'Send'))).toContain('type="button"')
    expect(renderToStaticMarkup(createElement(EpButton, { surface: 'sheet', type: 'submit' }, 'Send'))).toContain('type="submit"')
  })
})

describe('the composer matches the frozen r6 footer, field, focus ring and Send with strictly local classes', () => {
  const source = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')
  const formClass = /<form className="([^"]+)"/.exec(source)![1].split(' ')
  const fieldClass = /className="(min-h-11 min-w-0 flex-1 resize-none[^"]+)" \/>/.exec(source)![1].split(' ')

  it('takes its full-bleed inset from the actual parent: the form cancels exactly the sheet’s horizontal padding and sets the 12px footer inset and 8px top', () => {
    const sheetPad = /(?:^|\s)px-(\d+)(?:\s|$)/.exec(EP_THREAD_SHEET)![1]
    expect(formClass).toContain(`-mx-${sheetPad}`)
    expect(formClass).toContain('px-3')
    expect(formClass).toContain('pt-2')
    expect(formClass).toContain('pb-2')
    expect(formClass).toContain('border-t')
    expect(formClass).toContain('border-emerald-pearl-jade-mint/30')
    expect(formClass).not.toContain('mt-3')
    expect(formClass.filter((c) => /^(sticky|fixed|absolute|overflow)/.test(c))).toEqual([])
  })

  it('draws the field as r6 does: 9px radius, 9px 14px padding, 16px text at every width, the full Mint rim, and a 2px Emerald focus ring with no offset', () => {
    for (const token of ['rounded-[9px]', 'px-[14px]', 'py-[9px]', 'text-base', 'min-h-11', 'min-w-0', 'flex-1', 'resize-none', 'border', 'border-emerald-pearl-jade-mint', 'focus-visible:outline', 'focus-visible:outline-2', 'focus-visible:outline-offset-0', 'focus-visible:outline-emerald-pearl-emerald-green']) expect(fieldClass, token).toContain(token)
    for (const token of ['sm:text-sm', 'rounded-xl', 'px-4', 'py-2.5', 'focus-visible:outline-offset-2', 'border-emerald-pearl-jade-mint/30']) expect(fieldClass, token).not.toContain(token)
  })

  it('sizes Send locally to r6 (8px radius, 44px hit height, 7px 12px padding, 13px text) and leaves the shared button as it was', () => {
    expect(source).toContain('className="min-h-11 rounded-[8px] px-3 py-[7px] text-[13px]"')
    expect(readFileSync('src/components/emerald/styles.ts', 'utf8')).toContain("'inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border px-4 text-[15px] font-semibold")
  })

  it('keeps the submit wiring, the disabled guard, Enter and the single scroller', () => {
    expect(source).toContain('type="submit"')
    expect(source).toContain('disabled={sending || composing || unverified || !draft.trim()}')
    expect(source).toContain("e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() }")
    expect((source.match(/overflow-y-auto/g) ?? []).length).toBeGreaterThanOrEqual(1)
    expect(source).toContain('<ol className="flex-1 space-y-3 overflow-y-auto px-1 py-3" aria-live="polite">')
  })

  it('every class the composer uses generates CSS with the real configuration', async () => {
    const { default: postcss } = await import('postcss')
    const { default: tailwindcss } = await import('tailwindcss')
    const { default: config } = await import('../../tailwind.config')
    const tokens = [...formClass, ...fieldClass, ...'min-h-11 rounded-[8px] px-3 py-[7px] text-[13px]'.split(' ')]
    const css = (await postcss([tailwindcss({ ...config, content: [{ raw: tokens.join(' '), extension: 'html' }] })]).process('@tailwind utilities;', { from: undefined })).css
    const esc = (c: string) => c.replace(/[^a-zA-Z0-9_-]/g, (ch) => (ch === ',' ? '\\2c ' : `\\${ch}`))
    expect(tokens.filter((t) => !t.startsWith('focus-visible:') && !css.includes(`.${esc(t)}`))).toEqual([])
    expect(css).toMatch(/\.focus-visible\\:outline-offset-0:focus-visible\s*\{\s*outline-offset:\s*0px/)
  })
})
