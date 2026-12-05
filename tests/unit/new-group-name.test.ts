import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SETTINGS_PAGE_COPY } from '@/lib/format'
import { isDenial, SingleFlight } from '@/lib/group-mode'
import { confirmedFlag, mayApply } from '@/lib/new-group-name'

const ROW = 'src/app/(app)/settings/new-group-name-row.tsx'
const PAGE = 'src/app/(app)/settings/page.tsx'
const row = readFileSync(ROW, 'utf8')
const page = readFileSync(PAGE, 'utf8')

describe('the confirmed new-group value', () => {
  it('is a boolean or unknown, never a guessed Off', () => {
    expect(confirmedFlag(true)).toBe(true)
    expect(confirmedFlag(false)).toBe(false)
    for (const bad of [undefined, null, 'true', 'false', 0, 1, {}, []]) expect(confirmedFlag(bad), String(bad)).toBeNull()
  })

  it('applies a completion only to the same viewer and a still-mounted row', () => {
    expect(mayApply({ viewer: 'u1' }, { viewer: 'u1', mounted: true })).toBe(true)
    expect(mayApply({ viewer: 'u1' }, { viewer: 'u2', mounted: true })).toBe(false)
    expect(mayApply({ viewer: 'u1' }, { viewer: 'u1', mounted: false })).toBe(false)
  })

  it('allows one save at a time and treats 401 and 403 as a denial', () => {
    const flight = new SingleFlight()
    expect(flight.begin()).toBe(true)
    expect(flight.begin()).toBe(false)
    flight.end()
    expect(flight.begin()).toBe(true)
    expect(isDenial({ status: 401 })).toBe(true)
    expect(isDenial({ status: 403 })).toBe(true)
    expect(isDenial({ status: 400 })).toBe(false)
    expect(isDenial(new Error('network'))).toBe(false)
  })
})

describe('the new-group switch row', () => {
  it('uses the exact label with no icon, helper or footer', () => {
    expect(SETTINGS_PAGE_COPY.newGroupName).toBe('Show my name and photo in new groups')
    expect(row).toContain('{C.newGroupName}')
    expect(row).not.toMatch(/lucide-react|<Icon|aria-describedby|text-xs|text-muted-foreground/)
  })

  it('is a real switch carrying the confirmed value, with a stable log name', () => {
    expect(row).toContain('role="switch" aria-checked={confirmed}')
    expect(row).toContain('data-log="me.newGroupName"')
  })

  it('saves only the one preference through account.update and never flips before the server confirms', () => {
    expect(row.match(/call\(/g)).toHaveLength(1)
    expect(row).toContain("call('account.update', { showNameInNewGroups: next } as CommandInput<'account.update'>)")
    expect(row.indexOf('await call(')).toBeLessThan(row.indexOf('setConfirmed(next)'))
    expect(row).toContain('const next = !confirmed')
    expect(row.match(/setConfirmed\(next\)/g)).toHaveLength(1)
  })

  it('keeps the confirmed value on failure, announces only the error, and re-reads after a denial', () => {
    expect(row).toContain("toast.error(error instanceof Error ? error.message : 'Something went wrong.')")
    expect(row).not.toContain('toast.success')
    expect(row).toContain('if (isDenial(error)) router.refresh()')
    const failure = row.slice(row.indexOf('} catch'), row.indexOf('} finally'))
    expect(failure).not.toContain('setConfirmed')
  })

  it('guards against a double save, a stale viewer and an unmounted row, and shows a pending state', () => {
    expect(row).toContain('if (!flight.current.begin()) return')
    expect((row.match(/mayApply\(started, scope\.current\)/g) ?? []).length).toBe(3)
    expect(row).toContain('live.viewer = viewer')
    expect(row).toContain("aria-busy={pending || undefined} aria-disabled={pending || undefined}")
    expect(row).toContain('useEffect(() => { setConfirmed(value) }, [value])')
  })

  it('is keyed to the viewer on the Settings page and rendered only from a confirmed layout item', () => {
    expect(page).toContain("if (item.kind === 'newGroupName') return <NewGroupNameRow key={actor.userId} value={item.value} viewer={actor.userId} />")
    expect(page.match(/NewGroupNameRow/g)).toHaveLength(2)
  })
})
