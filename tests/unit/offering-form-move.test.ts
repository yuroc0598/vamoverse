import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { moveOffering, previewMoveOffering, updateOffering } from '@/api/sdk.gen'

const hooks = vi.hoisted(() => ({ store: [] as unknown[], at: 0 }))
const ui = vi.hoisted(() => ({ send: vi.fn(), ask: vi.fn(), refresh: vi.fn(), success: vi.fn(), note: vi.fn() }))
vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useState: (initial: unknown) => {
    const i = hooks.at++
    if (!(i in hooks.store)) hooks.store[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    return [hooks.store[i], (value: unknown) => { hooks.store[i] = value }]
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: ui.refresh }) }))
vi.mock('sonner', () => ({ toast: Object.assign(ui.note, { success: ui.success }) }))
vi.mock('@/lib/client/actions', () => ({ send: ui.send, sendWithQuestions: ui.ask }))

const { OfferingForm } = await import('@/components/offering-form')
const { ApiError } = await import('@/lib/api')

type Props = { children?: ReactNode; onClick?: () => Promise<void> }
const offering = { id: 'off_1', kind: 'group', title: 'Clinic', audience: 'all', startDate: '2027-01-04', startTime: '18:00', durationMinutes: 60, slotsPerDay: 1, repeatWeekdays: [2, 4], repeatEveryWeeks: 1, capacity: 8, priceCents: 0, methods: [], visibility: 'public', courtId: 'crt_1' }
const settings = { offersHitting: true, offersCoaching: true, timezone: 'America/Los_Angeles', payHow: { methodChoices: [] } }
function page() {
  hooks.at = 0
  const form = OfferingForm({ settings, courts: [], today: '2026-12-28', offering } as never) as ReactElement<{ onSubmit: (event: unknown) => Promise<void> }>
  const words: string[] = []
  const taps: Record<string, () => Promise<void>> = {}
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (typeof node === 'string') words.push(node)
    if (!isValidElement(node)) return
    const { props } = node as ReactElement<Props>
    if (props.onClick && typeof props.children === 'string') taps[props.children] = props.onClick
    walk(props.children)
  }
  walk(form)
  return { save: () => form.props.onSubmit({ preventDefault: () => undefined }), words, taps }
}
const asked = () => ui.ask.mock.calls.map(([operation]) => operation)

beforeEach(() => {
  hooks.store.length = 0
  vi.clearAllMocks()
  ui.send.mockRejectedValue(new ApiError('People are booked', 409, 'conflict', { reason: 'move_needed' }))
})

it('saves at once when the change moves nobody', async () => {
  ui.ask.mockResolvedValueOnce({ affected: [], text: '' }).mockResolvedValueOnce({ message: 'Saved.', notice: null, keptWithBookings: 0 })
  await page().save()
  expect(ui.send.mock.calls.map(([operation]) => operation)).toEqual([updateOffering])
  expect(asked()).toEqual([previewMoveOffering, moveOffering])
  expect(ui.success).toHaveBeenCalledWith('Saved.')
  expect(ui.refresh).toHaveBeenCalledOnce()
})

it('asks first when somebody is told, and then says which date kept its time', async () => {
  const text = 'Thu 6 PM → 7 PM. Ann will be told. They can cancel free until it starts.'
  const notice = 'Jan 7 stays at 11:30 AM because 7:00 PM is already taken that day.'
  ui.ask.mockResolvedValueOnce({ affected: [{ bookingId: 'bkg_1', name: 'Ann' }], text }).mockResolvedValueOnce({ message: 'Saved. Ann was told.', notice, keptWithBookings: 0 })
  await page().save()
  expect(asked()).toEqual([previewMoveOffering])
  expect(page().words).toContain(text)
  await page().taps['Save']()
  expect(asked()).toEqual([previewMoveOffering, moveOffering])
  expect(ui.success).toHaveBeenCalledWith('Saved. Ann was told.')
  expect(ui.note).toHaveBeenCalledWith(notice)
  expect(page().words).not.toContain(text)
})

it('takes the answer from before the question who is told into the save', async () => {
  const agreed = { allowOverlap: true, removeEmpty: true }
  ui.ask.mockImplementationOnce(async (_operation, input, _say, onAnswer) => {
    onAnswer({ ...input.body, ...agreed })
    return { affected: [{ bookingId: 'bkg_1', name: 'Ann' }], text: 'Ann will be told.' }
  }).mockResolvedValueOnce({ message: 'Saved. Ann was told.', notice: null, keptWithBookings: 0 })
  await page().save()
  await page().taps['Save']()
  expect(ui.ask.mock.calls[1][1]).toMatchObject({ path: { offeringId: 'off_1' }, body: { title: 'Clinic', ...agreed } })
})
