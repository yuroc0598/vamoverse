import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { DIRECT_FRAME, GROUP_FRAME } from '@/lib/thread-frame'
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
    expect(shell).toContain('pb-[var(--shell-pad-bottom)] pt-[var(--shell-pad-top)] md:p-6 md:pb-6')
    const navAt = shell.indexOf('<nav className="fixed inset-x-0 bottom-0 z-20')
    expect(navAt).toBeGreaterThan(0)
    const nav = shell.slice(navAt, shell.indexOf('>', navAt))
    expect(nav).toContain('ref={tabBar}')
    expect(nav).toContain('border-t')
    expect(nav).toContain('pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 md:hidden')
    expect(nav).not.toMatch(/\b(h|min-h|max-h)-/)
  })
})

describe('the Direct frame is exactly what it was', () => {
  it('is the same string and still ends 135px above the bar on a plain 844px phone, as measured', () => {
    expect(DIRECT_FRAME).toBe('mx-auto flex h-[calc(100dvh-13rem-env(safe-area-inset-bottom))] max-w-2xl flex-col md:h-[calc(100dvh-8rem)]')
    const env = { vh: 844, safeT: 0, safeB: 0 }
    const b = boxes(DIRECT_FRAME, env, NOMINAL(env))
    expect(b.bottom).toBe(652)
    expect(b.navTop).toBe(787)
    expect(b.band).toBe(135)
  })

  it('the old formula is reproduced by the evaluator, so the new numbers below are measured with the same ruler', () => {
    for (const env of SCENES) {
      const b = boxes(DIRECT_FRAME, env, NOMINAL(env))
      expect(b.height).toBe(env.vh - 208 - env.safeB)
    }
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

  it('shows the 135px the CTO measured as exactly what the fix removes', () => {
    const env = { vh: 844, safeT: 0, safeB: 0 }
    const before = boxes(DIRECT_FRAME, env, 57)
    const after = boxes(GROUP_FRAME, env, 57)
    expect(after.bottom - before.bottom).toBe(135)
    expect(after.band).toBe(0)
  })

  it('is mobile-only: from md up the Group frame is the Direct frame’s height with no margin', () => {
    const md = (frame: string) => frame.split(' ').filter((t) => t.startsWith('md:')).sort()
    expect(md(GROUP_FRAME)).toEqual(['md:h-[calc(100dvh-8rem)]', 'md:mb-0'])
    expect(md(DIRECT_FRAME)).toEqual(['md:h-[calc(100dvh-8rem)]'])
    const rest = (frame: string) => frame.split(' ').filter((t) => /^(mx-auto|flex|max-w-2xl|flex-col)$/.test(t))
    expect(rest(GROUP_FRAME)).toEqual(rest(DIRECT_FRAME))
  })
})

describe('the thread page and its footer region', () => {
  const page = readFileSync('src/app/(app)/messages/[id]/page.tsx', 'utf8')
  const conversation = readFileSync('src/app/(app)/messages/[id]/conversation.tsx', 'utf8')

  it('picks the frame by thread kind and defines no height of its own', () => {
    expect(page).toContain('<div className={group ? GROUP_FRAME : DIRECT_FRAME}>')
    expect(page).not.toMatch(/13rem|100dvh/)
  })

  it('the Group composer sits 8px above its edge as in the frozen mock, Direct keeps 12px, and the restricted and private-reply footers keep theirs', () => {
    expect(conversation).toContain("<form className={cn('mt-3 flex gap-2', group ? 'pb-2' : 'pb-3')}")
    expect(conversation).toContain('<p className="mt-3 pb-3 text-center text-sm text-muted-foreground">{cantSend}</p>')
    expect(conversation).toContain('<div className="mt-3 space-y-2 pb-3 text-center">')
  })

  it('adds no second separator: none of the three footer containers has a border, and none is sticky or fixed, so the only line at the seam is the tab bar’s own', () => {
    const containers = [
      '<p className="mt-3 pb-3 text-center text-sm text-muted-foreground">{cantSend}</p>',
      '<div className="mt-3 space-y-2 pb-3 text-center">',
      "<form className={cn('mt-3 flex gap-2', group ? 'pb-2' : 'pb-3')}",
    ]
    for (const tag of containers) {
      expect(conversation).toContain(tag)
      expect(tag).not.toMatch(/border|sticky|fixed|absolute/)
    }
    const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
    expect(shell).toContain('fixed inset-x-0 bottom-0 z-20 grid border-t')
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
    expect(shell).toMatch(/<nav className="fixed inset-x-0 bottom-0 z-20[^"]*" ref=\{tabBar\}/)
  })
})
