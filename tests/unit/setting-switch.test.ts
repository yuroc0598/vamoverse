import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { SettingSwitch } from '@/app/(app)/settings/setting-switch'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

const SWITCH = 'src/app/(app)/settings/setting-switch.tsx'
const source = readFileSync(SWITCH, 'utf8')

describe('the shared settings switch', () => {
  it('is a real switch carrying the confirmed value, with a stable log name', () => {
    const html = renderToStaticMarkup(createElement(SettingSwitch, {
      label: 'Show your name and photo in new groups', initial: false, logKey: 'privacy.showNameInNewGroups', boundary: 'b1',
      persist: async () => {}, reconcile: async () => false,
    }))
    expect(html).toContain('role="switch" aria-checked="false"')
    expect(html).toContain('Show your name and photo in new groups')
    expect(html).toContain('data-log="privacy.showNameInNewGroups"')
    expect(html).not.toMatch(/<svg|<Icon/)
  })

  it('commits one save per tap through the shared autosave, restoring on reject', () => {
    expect(source.match(/void field\.commit\(\)/g)).toHaveLength(1)
    expect(source).toContain('field.edit(!on); void field.commit()')
    expect(source).toContain('restoreOnReject: true')
    expect(source).not.toMatch(/setConfirmed\(next\)|setOn\(|useState\(/)
  })

  it('confirms from a bound read and refreshes the server state after every write', () => {
    expect(source).toContain('reconcile,')
    expect(source).toContain('router.refresh()')
    expect(source.indexOf('await persist(next)')).toBeLessThan(source.indexOf('router.refresh()'))
  })

  it('cannot apply a late result to a new session: every switch page keys the form to its boundary', () => {
    for (const page of [
      'src/app/(app)/settings/privacy/page.tsx',
      'src/app/(app)/settings/notifications/page.tsx',
      'src/app/(app)/settings/notifications/reminders/page.tsx',
      'src/app/(app)/settings/notifications/quiet-hours/page.tsx',
    ]) {
      expect(readFileSync(page, 'utf8'), page).toContain('key={boundary')
    }
  })

  it('stays disabled with no boundary, so a bearer render cannot write', () => {
    expect(source).toContain('disabled={!boundary || disabled}')
  })
})
