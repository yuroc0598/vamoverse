import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { asksAgain } from '@/components/layout/fresh-return'

describe('the Chat list asks the server again when somebody comes back to it (296)', () => {
  it('asks after a way back, and not when the list was opened anew', () => {
    expect(asksAgain('/messages', true, true)).toBe(true)
    expect(asksAgain('/messages', false, true)).toBe(false)
  })

  it('leaves every other page as the browser remembers it, a chat too', () => {
    for (const path of ['/messages/cnv_1', '/messages/todo', '/messages/students', '/calendar', '/money', '/settings', '/me', '/find']) expect(asksAgain(path, true, true), path).toBe(false)
  })

  it('keeps the remembered list without a network', () => {
    expect(asksAgain('/messages', true, false)).toBe(false)
  })

  it('counts the arrow and the browser as a way back, once for each arrival', () => {
    const shell = readFileSync('src/components/layout/AppShell.tsx', 'utf8')
    expect(shell).toContain('const freshReturn = useFreshReturn()')
    expect(shell).toContain('    freshReturn(pathname, back || expected)\n  }, [pathname, freshReturn])')
    expect(shell).not.toContain('refresh()')
  })

  it('hands the shell one function for good, a new one would scroll the page to the top', () => {
    const source = readFileSync('src/components/layout/fresh-return.ts', 'utf8')
    expect(source).toContain('const { refresh } = useRouter()')
    expect(source).toContain('}, [refresh])')
  })

  it('refreshes in a transition and keeps the place while the rows change', () => {
    const source = readFileSync('src/components/layout/fresh-return.ts', 'utf8')
    expect(source).toContain('if (asksAgain(pathname, returned, navigator.onLine)) ask(() => refresh())')
    expect(source.indexOf("style.setProperty('overflow-anchor', 'none')")).toBeGreaterThan(source.indexOf('if (!asking) return'))
    expect(source).toContain("requestAnimationFrame(() => requestAnimationFrame(() => style.removeProperty('overflow-anchor')))")
  })
})
