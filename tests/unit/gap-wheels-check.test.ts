import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { GapResponse } from '@/lib/calendar-gap'

const hooks = vi.hoisted(() => ({ store: [] as unknown[], at: 0, effects: [] as (() => void)[] }))
const calls = vi.hoisted(() => ({ save: vi.fn(), read: vi.fn(), refresh: vi.fn() }))
vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useState: (initial: unknown) => {
    const i = hooks.at++
    if (!(i in hooks.store)) hooks.store[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    return [hooks.store[i], (value: unknown) => { hooks.store[i] = value }]
  },
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: (run: () => void) => { hooks.effects.push(run) },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: calls.refresh }) }))
vi.mock('@/lib/client/calendar-gap', () => ({ gapCalls: calls }))

const { GapWheels } = await import('@/app/(app)/settings/coaching/gap/gap-wheels')

type Props = { children?: ReactNode; onClick?: () => void; onPick?: (value: number) => void; disabled?: boolean; ref?: (el: unknown) => void }
type Part = ReactElement<Props>
function parts(tree: ReactNode): Part[] {
  const found: Part[] = []
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!isValidElement(node)) return
    const part = node as Part
    if (part.props.onClick || part.props.onPick) found.push(part)
    walk(part.props.children)
  }
  walk(tree)
  return found
}
function page(): Part[] {
  hooks.at = 0
  return parts(GapWheels({ initial: { gapMinutes: 35, revision: 4 }, today: '2026-12-28', chatBoundary: 'b1', session: false }))
}
const wheels = () => page().filter((part) => part.props.onPick)
const buttons = () => page().filter((part) => part.props.onClick)
const off = () => wheels().map((wheel) => wheel.props.disabled)
function standsAt(wheel: Part): string {
  let shown = 'where it was'
  hooks.effects.length = 0
  for (const option of parts((wheel.type as (props: Props) => ReactNode)(wheel.props))) {
    option.props.ref!({ scrollIntoView: () => { shown = [option.props.children].flat().join('') } })
  }
  hooks.effects.forEach((run) => run())
  return shown
}
const read = (gapMinutes: number, revision: number): GapResponse => ({ status: 200, payload: { data: { gapMinutes, revision, items: [] } } })

beforeEach(() => {
  hooks.store.length = 0
  calls.save.mockResolvedValue(null)
  calls.read.mockResolvedValue(null)
})

it('offers Check again when the connection dropped, and shows what was saved once it is back', async () => {
  expect(buttons()).toEqual([])
  wheels()[1].props.onPick!(50)
  await vi.waitFor(() => expect(buttons().map((button) => button.props.children)).toEqual(['Check again']))
  expect(off()).toEqual([true, true])
  expect(standsAt(wheels()[1])).toBe('where it was')
  calls.read.mockResolvedValue(read(50, 5))
  buttons()[0].props.onClick!()
  await vi.waitFor(() => expect(off()).toEqual([false, false]))
  expect(buttons()).toEqual([])
  expect(standsAt(wheels()[1])).toBe('50 min')
  expect(calls.read).toHaveBeenLastCalledWith({ from: '2026-12-28', to: '2026-12-28', chatBoundary: 'b1' })
})

it('goes back to the saved time when the new one never arrived', async () => {
  wheels()[1].props.onPick!(50)
  await vi.waitFor(() => expect(buttons()).toHaveLength(1))
  calls.read.mockResolvedValue(read(35, 4))
  buttons()[0].props.onClick!()
  await vi.waitFor(() => expect(off()).toEqual([false, false]))
  expect(standsAt(wheels()[1])).toBe('35 min')
})
