import { readFileSync } from 'fs'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import config from '../../tailwind.config'
import { Toaster } from '@/components/ui/toaster'

const globals = readFileSync('src/app/globals.css', 'utf8')
const sonnerCss = readFileSync('node_modules/sonner/dist/styles.css', 'utf8').replace(/\s+/g, ' ')
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version: string }> }
const remind = readFileSync('src/app/(app)/money/remind-button.tsx', 'utf8')

const token = (name: string): [number, number, number] => {
  const m = new RegExp(`--${name}:\\s*(\\d+) (\\d+) (\\d+);`).exec(globals)
  if (!m) throw new Error(`missing --${name}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
const luminance = ([r, g, b]: number[]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
const contrast = (a: number[], b: number[]) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

const ERROR_FILL: [number, number, number] = [255, 240, 240]

const element = () => Toaster() as unknown as { props: Record<string, unknown> & { toastOptions: { classNames: Record<string, string> }; style: Record<string, string> } }

const compile = async (classes: string) => (await postcss([tailwindcss({ ...config, content: [{ raw: classes, extension: 'html' }] })]).process('@tailwind utilities;', { from: undefined })).css
const rules = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2].replace(/\s+/g, ' ').trim() }))

describe('shared Web success toast', () => {
  it('keeps the Toaster configuration and styles only the success and error variables', () => {
    const { props } = element()
    expect(Object.keys(props).sort()).toEqual(['mobileOffset', 'offset', 'position', 'richColors', 'style', 'toastOptions'])
    expect(props.richColors).toBe(true)
    expect(props.position).toBe('bottom-right')
    expect(props.offset).toEqual({ bottom: 24, right: 24 })
    expect(props.mobileOffset).toEqual({ bottom: 'calc(8rem + env(safe-area-inset-bottom))', left: 16, right: 16 })
    expect(props.style).toEqual({ '--success-bg': 'rgb(var(--ep-deep))', '--success-border': 'rgb(var(--ep-deep))', '--success-text': 'rgb(var(--ep-white))', '--error-text': 'rgb(var(--ep-red))' })
    expect(Object.keys(props.toastOptions)).toEqual(['classNames'])
    expect(Object.keys(props.toastOptions.classNames)).toEqual(['toast', 'success'])
  })

  it('is solid Deep Emerald with opaque white from the palette tokens, with AA text and non-text contrast', () => {
    const deep = token('ep-deep')
    const white = token('ep-white')
    expect(deep).toEqual([18, 75, 61])
    expect(white).toEqual([255, 255, 255])
    expect(contrast(white, deep), 'message text, icon, action label on the fill').toBeGreaterThan(4.5)
    expect(contrast(white, deep), 'white outline and white focus ring against the fill').toBeGreaterThan(3)
    expect(token('ep-red')).toEqual([167, 32, 45])
    expect(contrast(token('ep-red'), ERROR_FILL), 'error message text and icon on the unchanged error fill').toBeGreaterThanOrEqual(4.5)
    expect(Object.values(element().props.style).every((value) => value.startsWith('rgb(var(--ep-') && !value.includes('/') && !value.includes('rgba'))).toBe(true)
  })

  it('relies on the installed Sonner contract: the success variant reads the three variables and the other variants keep theirs', () => {
    expect(lock.packages['node_modules/sonner'].version).toBe('1.7.4')
    expect(sonnerCss).toContain("[data-rich-colors='true'][data-sonner-toast][data-type='success'] { background: var(--success-bg); border-color: var(--success-border); color: var(--success-text); }")
    for (const kept of ['--error-bg: hsl(359, 100%, 97%)', '--error-border: hsl(359, 100%, 94%)', '--error-text: hsl(360, 100%, 45%)', '--normal-bg: #fff', '--normal-border: var(--gray4)', '--normal-text: var(--gray12)', '--info-bg: hsl(208, 100%, 97%)', '--warning-bg: hsl(49, 100%, 97%)']) expect(sonnerCss).toContain(kept)
    expect(sonnerCss).toContain("[data-sonner-toast][data-styled='true'] [data-button] { border-radius: 4px;")
    expect(sonnerCss).toContain("[data-rich-colors='true'][data-sonner-toast][data-type='error'] { background: var(--error-bg); border-color: var(--error-border); color: var(--error-text); }")
    expect(sonnerCss).toContain(':where([data-sonner-toast]:focus-visible) { box-shadow: 0px 4px 12px rgba(0, 0, 0, 0.1), 0 0 0 2px rgba(0, 0, 0, 0.2); }')
  })

  it('scopes the action-button treatment to the success toast through descendant rules that outrank Sonner', async () => {
    const classes = element().props.toastOptions.classNames.success
    expect(classes.split(' ').length).toBe(6)
    expect(classes.split(' ').every((cls) => cls.startsWith('[&_[data-button]'))).toBe(true)
    const css = await compile(classes)
    const list = rules(css)
    expect(list.length).toBe(6)
    for (const rule of list) {
      expect(rule.selector).toMatch(/^\.\\\[\\&_\\\[data-button\\\](\\:focus-visible)?\\\]\\:[^ ]+ \[data-button\](:focus-visible)?$/)
      expect(rule.body.split('; ').every((decl) => decl.includes('!important') || decl.startsWith('--tw-shadow-colored'))).toBe(true)
    }
    expect(css).not.toContain('[data-sonner-toast]')
  })

  it('makes the success action button emerald with a white label, white outline and a white focus ring', async () => {
    const css = await compile(element().props.toastOptions.classNames.success)
    const body = (needle: string) => rules(css).filter((rule) => rule.selector.endsWith(needle)).map((rule) => rule.body).join(' ')
    const normal = body(' [data-button]')
    const focus = body(' [data-button]:focus-visible')
    expect(normal).toContain('border-width: 1px !important')
    expect(normal).toContain('border-style: solid !important')
    expect(normal).toContain('border-color: rgb(var(--ep-white)) !important')
    expect(normal).toContain('background-color: rgb(var(--ep-deep)) !important')
    expect(normal).toContain('color: rgb(var(--ep-white)) !important')
    expect(focus).toContain('--tw-shadow: 0 0 0 2px rgb(var(--ep-white)) !important')
    expect(focus).toContain('box-shadow: var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), var(--tw-shadow) !important')
    expect(contrast(token('ep-white'), token('ep-deep')), 'label, outline and ring against the button fill').toBeGreaterThan(4.5)
  })

  it('rings the toast element itself on keyboard focus with white, Deep Emerald and white layers over the existing drop shadow', async () => {
    const { props } = element()
    const cls = props.toastOptions.classNames.toast
    expect(cls.split(' ').length).toBe(1)
    const css = await compile(cls)
    const list = rules(css)
    expect(list.length).toBe(1)
    expect(list[0].selector.replace(/\\2c /g, ',')).toMatch(/^\.focus-visible\\:\\\[box-shadow\\:[^ ]+:focus-visible$/)
    expect(list[0].selector).not.toContain('focus-within')
    expect(list[0].body).toBe('box-shadow: 0 0 0 2px rgb(var(--ep-white)),0 0 0 5px rgb(var(--ep-deep)),0 0 0 7px rgb(var(--ep-white)),0 4px 12px rgba(0,0,0,0.1)')
    const widths = [...list[0].body.matchAll(/0 0 0 (\d+)px/g)].map((m) => Number(m[1]))
    expect(widths).toEqual([2, 5, 7])
    const mobile = props.mobileOffset as unknown as { left: number; right: number }
    const desktop = props.offset as unknown as { right: number; bottom: number }
    expect(Math.min(mobile.left, mobile.right, desktop.right, desktop.bottom), 'the 7px ring fits inside every viewport inset').toBeGreaterThan(7)
    expect(contrast(token('ep-deep'), token('ep-white')), 'the emerald ring is flanked by white on both sides').toBeGreaterThanOrEqual(3)
  })

  it('emits the ring and the success action rules when the real toaster.tsx file is scanned, as the build does', async () => {
    const css = (await postcss([tailwindcss({ ...config, content: ['src/components/ui/toaster.tsx'] })]).process('@tailwind utilities;', { from: undefined })).css
    const list = rules(css)
    const ring = list.filter((rule) => rule.selector.endsWith(':focus-visible') && !rule.selector.includes('[data-button]'))
    expect(ring.length).toBe(1)
    expect(ring[0].body).toBe('box-shadow: 0 0 0 2px rgb(var(--ep-white)),0 0 0 5px rgb(var(--ep-deep)),0 0 0 7px rgb(var(--ep-white)),0 4px 12px rgba(0,0,0,0.1)')
    const action = list.filter((rule) => rule.selector.includes('[data-button]'))
    expect(action.length).toBe(6)
    expect(action.every((rule) => /\[data-button\](:focus-visible)?$/.test(rule.selector) && rule.body.includes('!important'))).toBe(true)
    expect(list.length).toBe(7)
  })

  it('leaves the Money Mark paid Undo producer unchanged', () => {
    const call = remind.slice(remind.indexOf('toast.success(done.message, {'), remind.indexOf('refresh()\n        }}>{PAY_METHOD_LABELS[method]}'))
    expect(call).toContain('duration: Math.min(15_000, Math.max(1000, new Date(done.undoUntil).getTime() - Date.now())),')
    expect(call).toContain('action: { label: done.undoLabel, onClick: async () => {')
    expect(/style|className|classNames|actionButton/.test(call)).toBe(false)
  })
})
