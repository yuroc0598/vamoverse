import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiError } from '@/lib/api'
import { ERROR_REASONS } from '@/lib/format'
import { blankDeleteVerify, createDeleteVerifyFlow, deleteGates, staleDeleteMessage, type DeleteVerifyIo } from '@/lib/delete-verify'
import { deleteOverviewOf } from '@/lib/delete-overview'
import { DeleteVerifyView } from '@/app/(app)/settings/delete/delete-verify-view'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn() }) }))

const refused = (reason: string, details: Record<string, unknown> = {}) => new ApiError('refused', 400, 'refused', { reason, ...details })

function setup(io: Partial<DeleteVerifyIo> = {}) {
  const full: DeleteVerifyIo = {
    sendCode: vi.fn(async () => ({ resendAt: new Date(Date.now() + 30_000), expiresAt: new Date(Date.now() + 300_000) })),
    verifyCode: vi.fn(async () => 'proof_1'),
    remove: vi.fn(async () => {}),
    recount: vi.fn(async () => ({ bookings: 0, payments: 0 })),
    ...io,
  }
  return { flow: createDeleteVerifyFlow(full), io: full }
}

describe('blankDeleteVerify', () => {
  it('opens on the verify step with nothing sent', () => {
    expect(blankDeleteVerify()).toEqual({ step: 'verify', code: '', busy: null, problem: null, resendAt: null, retryAt: null, proof: null, question: false, confirm: '', done: false })
  })
})

describe('send and verify', () => {
  it('moves to the code step, then opens the question with the proof', async () => {
    const { flow, io } = setup()
    expect(await flow.send()).toBe(true)
    expect(flow.state().step).toBe('code')
    flow.setCode('042731')
    expect(await flow.verify()).toBe(true)
    expect(io.verifyCode).toHaveBeenCalledWith('042731')
    expect(flow.state().proof).toBe('proof_1')
    expect(flow.state().question).toBe(true)
  })
  it('clears a wrong code and says so', async () => {
    const { flow } = setup({ verifyCode: vi.fn(async () => { throw refused('code_wrong') }) })
    await flow.send()
    flow.setCode('000000')
    expect(await flow.verify()).toBe(false)
    expect(flow.state().code).toBe('')
    expect(flow.state().question).toBe(false)
    expect(flow.state().problem).toEqual({ message: ERROR_REASONS.code_wrong, field: 'code' })
  })
  it('stays quiet on resend while the wait runs', async () => {
    const { flow, io } = setup()
    await flow.send()
    expect(await flow.resend(Date.now())).toBe(false)
    expect(io.sendCode).toHaveBeenCalledTimes(1)
  })
})

describe('remove', () => {
  async function questioned(io: Partial<DeleteVerifyIo> = {}) {
    const s = setup(io)
    await s.flow.send()
    s.flow.setCode('042731')
    expect(await s.flow.verify()).toBe(true)
    return s
  }
  it('needs DELETE typed before it calls', async () => {
    const { flow, io } = await questioned()
    flow.setConfirm('DELETE!')
    expect(await flow.remove()).toBe(false)
    expect(io.remove).not.toHaveBeenCalled()
    flow.setConfirm('DELETE')
    expect(await flow.remove()).toBe(true)
    expect(io.remove).toHaveBeenCalledWith('proof_1')
    expect(flow.state().done).toBe(true)
  })
  it('sends an expired proof back to the start', async () => {
    const { flow } = await questioned({ remove: vi.fn(async () => { throw refused('proof_expired') }) })
    flow.setConfirm('DELETE')
    expect(await flow.remove()).toBe(false)
    expect(flow.state().step).toBe('verify')
    expect(flow.state().question).toBe(false)
    expect(flow.state().problem?.message).toBe(ERROR_REASONS.proof_expired)
  })
  it('counts fresh blockers when something new came up, and names them', async () => {
    const conflict = new ApiError('blocked', 409, 'conflict', {})
    const { flow } = await questioned({ remove: vi.fn(async () => { throw conflict }), recount: vi.fn(async () => ({ bookings: 1, payments: 1 })) })
    flow.setConfirm('DELETE')
    expect(await flow.remove()).toBe(false)
    expect(flow.state().question).toBe(false)
    expect(flow.state().problem).toEqual({ message: 'Something new is open: 1 booking and 1 payment. Nothing was deleted.', field: 'stale' })
    const plural = await questioned({ remove: vi.fn(async () => { throw conflict }), recount: vi.fn(async () => ({ bookings: 2, payments: 0 })) })
    plural.flow.setConfirm('DELETE')
    expect(await plural.flow.remove()).toBe(false)
    expect(plural.flow.state().problem?.message).toBe('Something new is open: 2 bookings. Nothing was deleted.')
    expect(staleDeleteMessage(0, 0)).toBe('Something new is open. Nothing was deleted.')
    expect(staleDeleteMessage(1, 3)).toBe('Something new is open: 1 booking and 3 payments. Nothing was deleted.')
  })
  it('closes the question without losing the proof', async () => {
    const { flow } = await questioned()
    flow.closeQuestion()
    expect(flow.state().question).toBe(false)
    expect(flow.state().proof).toBe('proof_1')
    expect(flow.state().step).toBe('code')
  })
})

describe('deleteGates', () => {
  it('Continue needs six digits and removal needs DELETE', () => {
    const base = { ...blankDeleteVerify(), step: 'code' as const }
    expect(deleteGates(base, Date.now()).verify).toBe(true)
    expect(deleteGates({ ...base, code: '042731' }, Date.now()).verify).toBe(false)
    const open = { ...base, question: true, proof: 'proof_1' }
    expect(deleteGates(open, Date.now()).remove).toBe(true)
    expect(deleteGates({ ...open, confirm: 'DELETE' }, Date.now()).remove).toBe(false)
  })
})

describe('deleteOverviewOf', () => {
  it('reads the finished rows, dropping malformed entries', () => {
    const overview = deleteOverviewOf({
      toCancel: [{ id: 'bkg_1', title: 'Tue, Dec 1 · Junior Development', detail: 'Noah', path: '/b/bkg_1' }, { id: 'bad' }],
      toSettle: [{ id: 'bkg_9', title: 'Alex · Leo’s private lesson', detail: '$35 reported · waiting for Alex', path: '/b/bkg_9' }],
      canDelete: false,
      children: ['Noah Kim', 'Leo Kim', {}],
    })
    expect(overview).toEqual({
      toCancel: [{ id: 'bkg_1', title: 'Tue, Dec 1 · Junior Development', detail: 'Noah', path: '/b/bkg_1' }],
      toSettle: [{ id: 'bkg_9', title: 'Alex · Leo’s private lesson', detail: '$35 reported · waiting for Alex', path: '/b/bkg_9' }],
      canDelete: false,
      children: [{ name: 'Noah Kim' }, { name: 'Leo Kim' }],
    })
  })
  it('fails closed on anything unexpected', () => {
    expect(deleteOverviewOf(null)).toEqual({ toCancel: [], toSettle: [], canDelete: false, children: [] })
    expect(deleteOverviewOf({ canDelete: 'yes' })).toMatchObject({ canDelete: false })
  })
})

describe('delete list phase', () => {
  const noop = () => {}
  it('shows children, the first four bookings with a more link, payments, and a disabled Continue', () => {
    const overview = deleteOverviewOf({
      toCancel: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `bkg_${n}`, title: `Booking ${n}`, detail: 'Noah', path: `/b/bkg_${n}` })),
      toSettle: [{ id: 'bkg_9', title: 'Alex · Leo’s private lesson', detail: '$35 reported · waiting for Alex', path: '/b/bkg_9' }],
      canDelete: false,
      children: [{ name: 'Noah Kim' }, { name: 'Leo Kim' }],
    })
    const html = renderToStaticMarkup(DeleteVerifyView({ phase: 'list', overview, state: blankDeleteVerify(), maskedPhone: '(415) •••-0103', now: Date.now(), settingsHref: '/settings', onContinue: noop, onCancelList: noop, onSend: noop, onVerify: noop, onResend: noop, onCode: noop, onConfirm: noop, onRemove: noop, onCloseQuestion: noop, onBack: noop }) as unknown as React.ReactElement)
    expect(html).toContain('Deleting your account permanently removes your profile and your children’s data.')
    expect(html).toContain('Children on this account (2)')
    expect(html).toContain('Upcoming bookings to cancel first (6)')
    expect(html).toContain('Booking 4')
    expect(html).not.toContain('Booking 5')
    expect(html).toContain('…and 2 more in Calendar.')
    expect(html).toContain('Payments to settle first (1)')
    expect(html).toContain('$35 reported · waiting for Alex')
    expect(html).toContain('Cancel these bookings and settle these payments first.')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Continue to verification<\/button>/)
  })
  it('shows the stale sentence on the list after something new came up', () => {
    const overview = deleteOverviewOf({ toCancel: [{ id: 'bkg_1', title: 'Booking 1', detail: '', path: '/b/bkg_1' }], toSettle: [{ id: 'bkg_2', title: 'Pay 2', detail: '', path: '/b/bkg_2' }], canDelete: false, children: [] })
    const state = { ...blankDeleteVerify(), problem: { message: 'Something new is open: 1 booking and 1 payment. Nothing was deleted.', field: 'stale' as const } }
    const html = renderToStaticMarkup(DeleteVerifyView({ phase: 'list', overview, state, maskedPhone: '(415) •••-0103', now: Date.now(), settingsHref: '/settings', onContinue: noop, onCancelList: noop, onSend: noop, onVerify: noop, onResend: noop, onCode: noop, onConfirm: noop, onRemove: noop, onCloseQuestion: noop, onBack: noop }) as unknown as React.ReactElement)
    expect(html).toContain('Something new is open: 1 booking and 1 payment. Nothing was deleted.')
  })
  it('asks juniors’ data once in the last question, and wants DELETE typed exactly', () => {
    const overview = deleteOverviewOf({ toCancel: [], toSettle: [], canDelete: true, children: [{ name: 'Noah Kim' }] })
    const state = { ...blankDeleteVerify(), step: 'code' as const, proof: 'proof_1', question: true, confirm: 'delete' }
    const html = renderToStaticMarkup(DeleteVerifyView({ phase: 'flow', overview, state, maskedPhone: '(415) •••-0103', now: Date.now(), settingsHref: '/settings', onContinue: noop, onCancelList: noop, onSend: noop, onVerify: noop, onResend: noop, onCode: noop, onConfirm: noop, onRemove: noop, onCloseQuestion: noop, onBack: noop }) as unknown as React.ReactElement)
    expect(html).toContain('This permanently deletes your profile and your juniors’ data. It can’t be undone.')
    expect(html).toContain('Type DELETE exactly to continue.')
    expect(html).not.toContain('Children on this account')
  })
})
