import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import {
  inviteFirstName,
  inviteOf,
  invitePayPath,
  isInviteCard,
  performInviteButton,
  type InviteDeps,
} from '@/lib/invite-card'
import { inviteLessonMaya } from './invite-card-data'

describe('invite card guards', () => {
  it('reads the card under the invite key', () => {
    const card = inviteLessonMaya()
    expect(inviteOf({ invite: card })).toBe(card)
    expect(inviteOf({})).toBeNull()
    expect(inviteOf(null)).toBeNull()
    expect(isInviteCard(card)).toBe(true)
    expect(isInviteCard({ inviteId: 'x' })).toBe(false)
  })
  it('reads first names', () => {
    expect(inviteFirstName('Maya Chen')).toBe('Maya')
  })
  it('accept on a paid lesson pays on the booking page, never the server path', () => {
    expect(invitePayPath('lesson', 'bkg_1', '/sessions/ses_1')).toBe('/b/bkg_1')
    expect(invitePayPath('hitting', 'bkg_2', '/sessions/ses_2')).toBe('/b/bkg_2')
    expect(invitePayPath('group', 'bkg_3', '/sessions/ses_3')).toBe('/b/bkg_3')
  })
  it('camps and tournaments keep the invite page', () => {
    expect(invitePayPath('camp', 'bkg_4', '/e/camp_1')).toBe('/e/camp_1')
    expect(invitePayPath('tournament', 'bkg_5', '/e/t_1')).toBe('/e/t_1')
    expect(invitePayPath('camp', 'bkg_4', null)).toBe('/b/bkg_4')
  })
})

describe('invite card buttons', () => {
  const deps = (): InviteDeps & { calls: string[] } => {
    const calls: string[] = []
    return {
      calls,
      accept: async () => { calls.push('accept'); return { checkoutUrl: 'https://pay.example/c/1' } },
      decline: async () => { calls.push('decline'); return {} },
      cancel: async () => { calls.push('cancel'); return {} },
      push: (path) => { calls.push(`push:${path}`) },
    }
  }

  it('accept carries the checkout url', async () => {
    const d = deps()
    const result = await performInviteButton('accept', null, d)
    expect(result).toEqual({ status: 'accepted', checkout: 'https://pay.example/c/1' })
    expect(d.calls).toEqual(['accept'])
  })
  it('decline and cancel post once', async () => {
    expect(await performInviteButton('decline', null, deps())).toEqual({ status: 'posted' })
    expect(await performInviteButton('cancel', null, deps())).toEqual({ status: 'posted' })
  })
  it('view invite navigates when the event path exists and stays out when it does not', async () => {
    const d = deps()
    expect(await performInviteButton('viewInvite', '/events/e_1', d)).toEqual({ status: 'navigated' })
    expect(d.calls).toEqual(['push:/events/e_1'])
    expect(await performInviteButton('viewInvite', null, deps())).toEqual({ status: 'omitted' })
  })
  it('failures reach the caller; the server checks the invite as today', async () => {
    const d = deps()
    d.decline = async () => { throw new ApiError('That invite ended.', 410, 'gone', {}) }
    await expect(performInviteButton('decline', null, d)).rejects.toThrow('That invite ended.')
  })
  it('accept with a price opens the pay page without calling first', async () => {
    const d = deps()
    const result = await performInviteButton('accept', null, d, '/b/bkg_1', 9000)
    expect(result).toEqual({ status: 'navigated' })
    expect(d.calls).toEqual(['push:/b/bkg_1'])
  })
  it('accept opens the pay page when the server needs a pay method', async () => {
    const d = deps()
    d.accept = async () => { throw new ApiError('Choose how you’ll pay.', 400, 'bad_request', { reason: 'method_required' }) }
    const result = await performInviteButton('accept', null, d, '/b/bkg_1')
    expect(result).toEqual({ status: 'navigated' })
    expect(d.calls).toEqual(['push:/b/bkg_1'])
  })
  it('accept rethrows method_required with nowhere to go, and any other failure', async () => {
    const d = deps()
    d.accept = async () => { throw new ApiError('Choose how you’ll pay.', 400, 'bad_request', { reason: 'method_required' }) }
    await expect(performInviteButton('accept', null, d)).rejects.toThrow('Choose how you’ll pay.')
    const e = deps()
    e.accept = async () => { throw new ApiError('That invite ended.', 410, 'gone', {}) }
    await expect(performInviteButton('accept', null, e, '/b/bkg_1')).rejects.toThrow('That invite ended.')
    expect(e.calls).toEqual([])
  })
})
