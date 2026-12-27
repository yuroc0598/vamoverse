import { readFileSync } from 'fs'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const shown = vi.hoisted(() => ({ tree: null as unknown, unmounted: 0 }))
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: (tree: unknown) => { shown.tree = tree }, unmount: () => { shown.unmounted += 1 } }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))

const { SIGN_OUT_CONFIRM, SignOutButton, confirmAndSignOut } = await import('@/app/(app)/me/sign-out-button')
const { choose } = await import('@/lib/client/choose')

const source = readFileSync('src/app/(app)/me/sign-out-button.tsx', 'utf8')

function nodes(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) { node.forEach((n) => nodes(n, out)); return out }
  if (!isValidElement(node)) return out
  out.push(node)
  nodes((node.props as { children?: ReactNode }).children, out)
  return out
}
const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join('') : typeof node === 'string' || typeof node === 'number' ? String(node) : isValidElement(node) ? text((node.props as { children?: ReactNode }).children) : '')
const buttons = () => nodes(shown.tree as ReactNode).filter((n) => n.type === 'button') as ReactElement<{ onClick: () => void; children: ReactNode; className: string }>[]
const press = (label: string) => {
  const found = buttons().filter((b) => text(b.props.children) === label)
  expect(found).toHaveLength(1)
  found[0].props.onClick()
}

vi.stubGlobal('document', { createElement: () => ({ remove: () => undefined }), body: { appendChild: () => undefined }, addEventListener: () => undefined, removeEventListener: () => undefined })
afterEach(() => { shown.tree = null; shown.unmounted = 0 })

const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve() }
function setup(over: Partial<{ pick: typeof choose; post: () => Promise<boolean> }> = {}) {
  const calls: string[] = []
  const guard = { current: false }
  const deps = {
    pick: over.pick ?? choose,
    post: over.post ?? (async () => { calls.push('post'); return true }),
    leave: () => { calls.push('leave') },
  }
  return { calls, guard, deps, run: () => confirmAndSignOut(guard, deps) }
}

describe('Sign out asks first, with the alert sentence and the two alert words', () => {
  it('pins the exact copy', () => {
    expect(SIGN_OUT_CONFIRM).toEqual({ title: 'Sign out?', body: 'End this session on this device.', confirm: 'Sign out', cancel: 'Cancel' })
  })

  it('shows the title, the sentence, then Cancel and Sign out in that order, green and red words, and nothing else to press', async () => {
    const t = setup()
    const done = t.run()
    await flush()
    const tree = nodes(shown.tree as ReactNode)
    const dialog = tree.find((n) => (n.props as { role?: string }).role === 'dialog') as ReactElement<{ role: string; 'aria-modal': string; onClick?: unknown; onKeyDown?: unknown }>
    expect(dialog.props['aria-modal']).toBe('true')
    expect(dialog.props.onClick).toBeDefined()
    expect(dialog.props.onKeyDown).toBeUndefined()
    expect(tree.find((n) => n.type === 'h2')?.props).toMatchObject({ children: 'Sign out?' })
    expect(tree.find((n) => n.type === 'p')?.props).toMatchObject({ children: 'End this session on this device.' })
    expect(buttons().map((b) => text(b.props.children))).toEqual(['Cancel', 'Sign out'])
    expect(buttons()[0].props.className).toContain('text-emerald-pearl-emerald-green')
    expect(buttons()[1].props.className).toContain('text-emerald-pearl-alert-red')
    expect(t.calls).toEqual([])
    press('Cancel')
    expect(await done).toBe(false)
  })

  it('does nothing before the person answers: no sign-out request, no navigation', async () => {
    const t = setup()
    const done = t.run()
    await flush()
    expect(t.calls).toEqual([])
    press('Cancel')
    await done
  })
})

describe('Cancel cannot sign out', () => {
  it('Cancel closes the dialog, sends no request, does not navigate and leaves the row usable', async () => {
    const t = setup()
    const first = t.run()
    await flush()
    press('Cancel')
    expect(await first).toBe(false)
    expect(t.calls).toEqual([])
    expect(shown.unmounted).toBe(1)
    expect(t.guard.current).toBe(false)
    const again = t.run()
    await flush()
    expect(buttons()).toHaveLength(2)
    press('Cancel')
    expect(await again).toBe(false)
    expect(t.calls).toEqual([])
  })

  it('any answer that is not an explicit Sign out (no answer, an unknown key) is Cancel', async () => {
    for (const answer of [null, undefined, 'no', 'NO', 'yes ', '', 0, false]) {
      const t = setup({ pick: (async () => answer) as unknown as typeof choose })
      expect(await t.run()).toBe(false)
      expect(t.calls).toEqual([])
      expect(t.guard.current).toBe(false)
    }
  })
})

describe('Sign out confirms once and runs the existing sign-out work', () => {
  it('Sign out posts once, then leaves, and the dialog is gone', async () => {
    const t = setup()
    const done = t.run()
    await flush()
    press('Sign out')
    expect(await done).toBe(true)
    expect(t.calls).toEqual(['post', 'leave'])
    expect(shown.unmounted).toBe(1)
  })

  it('asks with exactly the pinned title, sentence and labels', async () => {
    const pick = vi.fn(async () => 'no') as unknown as typeof choose
    const t = setup({ pick })
    await t.run()
    expect(pick).toHaveBeenCalledTimes(1)
    expect(pick).toHaveBeenCalledWith('End this session on this device.', { yes: 'Sign out', no: 'Cancel' }, ['no', 'yes'], 'Sign out?', { alert: true, tones: { yes: 'danger' } })
  })

  it('a second tap while the dialog is open, or while the request is in flight, or after it succeeded, never asks or posts again', async () => {
    let release: () => void = () => undefined
    const post = vi.fn(() => new Promise<boolean>((resolve) => { release = () => resolve(true) }))
    const pick = vi.fn(async () => 'yes') as unknown as typeof choose
    const t = setup({ pick, post })
    const first = t.run()
    expect(await t.run()).toBe(false)
    await flush()
    expect(await t.run()).toBe(false)
    expect(post).toHaveBeenCalledTimes(1)
    expect(pick).toHaveBeenCalledTimes(1)
    release()
    expect(await first).toBe(true)
    expect(await t.run()).toBe(false)
    expect(post).toHaveBeenCalledTimes(1)
    expect(pick).toHaveBeenCalledTimes(1)
    expect(t.calls).toEqual(['leave'])
  })

  it('a failed request does not navigate, surfaces as before, and the next tap can retry from the dialog', async () => {
    let fail = true
    const calls: string[] = []
    const guard = { current: false }
    const deps = {
      pick: (async () => 'yes') as unknown as typeof choose,
      post: async () => { calls.push('post'); if (fail) throw new Error('network'); return true },
      leave: () => { calls.push('leave') },
    }
    await expect(confirmAndSignOut(guard, deps)).rejects.toThrow('network')
    expect(calls).toEqual(['post'])
    expect(guard.current).toBe(false)
    fail = false
    expect(await confirmAndSignOut(guard, deps)).toBe(true)
    expect(calls).toEqual(['post', 'post', 'leave'])
  })

  it('the request is the existing sign-out call and the navigation is the existing one', () => {
    expect(source).toContain('post: signOutRequest')
    expect(source).toContain("router.replace('/login'); router.refresh()")
    expect(source.indexOf('await deps.pick(')).toBeLessThan(source.indexOf('await deps.post()'))
    const helper = readFileSync('src/lib/client/sign-out.ts', 'utf8')
    expect(helper).toContain('await send(signOut, {})')
  })

  it('a false post toasts, does not leave, and the next tap can retry', async () => {
    const calls: string[] = []
    const guard = { current: false }
    const deps = {
      pick: (async () => 'yes') as unknown as typeof choose,
      post: async () => { calls.push('post'); return false },
      leave: () => { calls.push('leave') },
    }
    toastError.mockClear()
    expect(await confirmAndSignOut(guard, deps)).toBe(false)
    expect(calls).toEqual(['post'])
    expect(guard.current).toBe(false)
    expect(toastError).toHaveBeenCalledTimes(1)
  })
})

describe('placement and row are unchanged', () => {
  it('renders the same row button with the given label and no dialog until tapped', () => {
    const html = renderToStaticMarkup(createElement(SignOutButton, { label: 'Sign out' }))
    const rowClass = html.match(/^<button type="button" class="([^"]*)">/)![1]
    expect(html).toMatch(new RegExp('^<button type="button" class="' + rowClass.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&') + '"><svg [^>]*class="[^"]*h-\\[18px\\][^"]*"[^>]*aria-hidden="true"[^>]*>.*</svg><span class="min-w-0 flex-1">Sign out</span></button>$'))
    expect((html.match(/<svg\b/g) ?? []).length).toBe(1)
    expect(html).toContain('min-h-[53px]')
    expect(html).toContain('text-[15px] font-semibold')
    expect(html).not.toContain('dialog')
    expect(html).not.toContain('Sign out?')
  })

  it('Settings still renders this one button at its existing place with the item title', () => {
    const page = readFileSync('src/app/(app)/settings/page.tsx', 'utf8')
    expect(page).toContain("import { SignOutButton } from '../me/sign-out-button'")
    expect(page).toContain("if (item.kind === 'signOut') return <SignOutButton label={item.title} centered={centered} />")
    expect(page).not.toMatch(/LogOut|icon=\{LogOut\}/)
    const layout = readFileSync('src/lib/settings-layout.ts', 'utf8')
    expect(layout).toContain("{ kind: 'signOut', title: labels.signOut }")
  })

  it('uses the existing shared choose dialog, with no new dialog component and no copy added to the shared format file', () => {
    expect(source).toContain("import { choose } from '@/lib/client/choose'")
    expect(source).not.toMatch(/createRoot|createPortal|role="dialog"|alertdialog/)
    const format = readFileSync('src/lib/format.ts', 'utf8')
    expect(format).not.toContain('End this session on this device.')
    expect(format).not.toContain('Sign out?')
  })
})
