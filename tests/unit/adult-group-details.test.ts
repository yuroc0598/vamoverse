import { describe, expect, it, vi } from 'vitest'
import { CommandError } from '@/lib/client/api'
import { ADULT_GROUP_COPY } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import type { AdultGroupApi } from '@/lib/adult-group-api'
import {
  addedMessage, adminFailure, adultCalls, MissingBoundary, type AdultScope, adminScopeKey, ADULT_GROUP_DETAILS_COPY as D, adultControls, adultMember, isAdultGroup, performAdminWrite, runAdminWrite, toggled, renameCheck,
  viewerIsAdmin, type AdminHooks, type AdminLive,
} from '@/lib/adult-group-details'

const failure = (status: number, reason?: string) => new CommandError('x', 'code', status, reason ? { reason } : undefined)

describe('which threads take the standalone branches', () => {
  it('only the adult_group kind, and the viewer is admin only on the exact server flag', () => {
    expect(isAdultGroup('adult_group')).toBe(true)
    for (const kind of ['group', 'event', 'offering', 'direct', 'pair', '', undefined, null, 'ADULT_GROUP']) expect(isAdultGroup(kind)).toBe(false)
    expect(viewerIsAdmin({ admin: true })).toBe(true)
    for (const thread of [{}, { admin: false }, { admin: 'true' }, { admin: 1 }, { coach: true }, null, undefined, 'x']) expect(viewerIsAdmin(thread)).toBe(false)
  })

  it('reads a member only by its opaque ref and its admin flag, never an identifier of the person', () => {
    expect(adultMember({ ref: 'm_abc', admin: true, userId: 'usr_real', label: 'Maya' })).toEqual({ ref: 'm_abc', admin: true })
    expect(adultMember({ ref: '', admin: 'yes' })).toEqual({ ref: null, admin: false })
    expect(adultMember({ userId: 'usr_real' })).toEqual({ ref: null, admin: false })
    expect(adultMember(null)).toEqual({ ref: null, admin: false })
  })

  it('every admin control follows the role and Leave follows the server permission, with no switch in the page', () => {
    expect(adultControls({ admin: true, canLeave: true })).toEqual({ rename: true, remove: true, posting: true, add: true, leave: true })
    expect(adultControls({ admin: false, canLeave: true })).toEqual({ rename: false, remove: false, posting: false, add: false, leave: true })
    expect(adultControls({ admin: false, canLeave: false })).toEqual({ rename: false, remove: false, posting: false, add: false, leave: false })
    expect(adultControls({ admin: true, canLeave: false })).toMatchObject({ rename: true, leave: false })
  })
})

describe('the group name for Rename', () => {
  it('trims, requires a name and bounds the length', () => {
    expect(renameCheck('  Saturday crew  ')).toEqual({ ok: true, name: 'Saturday crew' })
    expect(renameCheck('   ')).toEqual({ ok: false, message: D.nameRequired })
    expect(renameCheck('x'.repeat(60))).toMatchObject({ ok: true })
    expect(renameCheck('x'.repeat(61))).toEqual({ ok: false, message: D.nameTooLong.replace('{max}', '60') })
  })
})

describe('what each outcome says and whether the page re-reads', () => {
  it('only a received busy 503 says nothing changed without re-reading', () => {
    expect(adminFailure(failure(503, 'adult_groups_busy'))).toMatchObject({ outcome: 'busy_rollback', message: D.busy, reconcile: false })
    expect(D.busy).toMatch(/Nothing changed/)
  })

  it('an unknown outcome never claims nothing changed and re-reads the saved state', () => {
    for (const error of [new Error('network down'), failure(500), failure(502), failure(503), failure(503, 'something_else'), failure(504, 'adult_groups_busy')]) {
      const result = adminFailure(error)
      expect(result).toMatchObject({ outcome: 'uncertain', reconcile: true })
      expect(result.message).toBe(D.uncertain)
      expect(result.message).not.toMatch(/nothing changed/i)
    }
  })

  it('a 404 on Add is a generic eligibility message that names nobody; elsewhere it is a changed group and re-reads', () => {
    expect(adminFailure(failure(404, 'not_found'), 'add')).toMatchObject({ message: D.eligibility, reconcile: false })
    expect(adminFailure(failure(404), 'other')).toMatchObject({ message: D.groupChanged, reconcile: true })
    expect(D.eligibility).not.toMatch(/\{|@/)
  })

  it('a lost admin role, a full group and a rate limit each say so; a pre-commit refusal says nothing changed', () => {
    expect(adminFailure(failure(403, 'not_group_admin'))).toMatchObject({ message: D.notAdmin, reconcile: true })
    expect(adminFailure(failure(400, 'group_full'))).toMatchObject({ message: D.full, reconcile: false })
    expect(adminFailure(failure(429, 'rate_limited'))).toMatchObject({ message: D.limited, reconcile: false })
    expect(adminFailure(failure(400))).toMatchObject({ message: D.refused, reconcile: false })
    expect(adminFailure(failure(409, 'request_closed'))).toMatchObject({ message: D.refused })
  })

  it('Add while new admissions are switched off says so and changes nothing, without re-reading', () => {
    expect(adminFailure(failure(403, 'adult_groups_unavailable'), 'add')).toMatchObject({ outcome: 'unavailable', message: ADULT_GROUP_COPY.addUnavailable, reconcile: false })
  })

  it('the add result is only the aggregate count and never claims who was added', () => {
    expect(addedMessage(7)).toBe('Done. The group now has 7 members.')
    expect(addedMessage(undefined)).toBe(D.saved)
    expect(addedMessage({ added: ['a'] })).toBe(D.saved)
  })

  it('selection toggles without mutating the list', () => {
    const start = ['a']
    expect(toggled(start, 'b')).toEqual(['a', 'b'])
    expect(toggled(['a', 'b'], 'a')).toEqual(['b'])
    expect(start).toEqual(['a'])
  })
})

const live = (key: string, over: Partial<AdminLive> = {}): AdminLive => ({ threadId: key, boundary: null, epoch: 0, mounted: true, ...over })

function hooks<T>() {
  const log: string[] = []
  const h: AdminHooks<T> = {
    setPending: (p) => { log.push(`pending:${p}`) },
    setNotice: (m) => { log.push(`notice:${m}`) },
    onDone: () => { log.push('done'); return 'ok' },
    notifyDone: (m) => { log.push(`toast:${m}`) },
    reconcile: () => { log.push('reconcile') },
  }
  return { h, log }
}

describe('an admin write runs once, for its own account, session and group', () => {
  const key = adminScopeKey('thr_1', 'usr_a', 'bnd_1')

  it('a successful write notifies and re-reads, with one call', async () => {
    const { h, log } = hooks<{ ok: true }>()
    const job = vi.fn(async () => ({ ok: true as const }))
    const result = await performAdminWrite({ flight: new SingleFlight(), scopeKey: key, live: () => live(key), job, hooks: h })
    expect(result).toMatchObject({ ok: true })
    expect(job).toHaveBeenCalledTimes(1)
    expect(log).toEqual(['pending:true', 'notice:null', 'done', 'toast:ok', 'reconcile', 'pending:false'])
  })

  it('an uncertain failure re-reads once and is never replayed', async () => {
    const { h, log } = hooks<unknown>()
    const job = vi.fn(async () => { throw failure(504) })
    const flight = new SingleFlight()
    const result = await performAdminWrite({ flight, scopeKey: key, live: () => live(key), job, hooks: h })
    expect(result).toMatchObject({ ok: false, outcome: 'uncertain', reconcile: true })
    expect(job).toHaveBeenCalledTimes(1)
    expect(log).toEqual(['pending:true', 'notice:null', `notice:${D.uncertain}`, 'reconcile', 'pending:false'])
    await new Promise((r) => setTimeout(r, 5))
    expect(job).toHaveBeenCalledTimes(1)
  })

  it('a known busy rollback shows its message without a re-read', async () => {
    const { h, log } = hooks<unknown>()
    await performAdminWrite({ flight: new SingleFlight(), scopeKey: key, live: () => live(key), job: async () => { throw failure(503, 'adult_groups_busy') }, hooks: h })
    expect(log).toEqual(['pending:true', 'notice:null', `notice:${D.busy}`, 'pending:false'])
  })

  it('a second tap while one write is in flight is ignored and sends nothing', async () => {
    const { h } = hooks<number>()
    let release: (n: number) => void = () => undefined
    const job = vi.fn(() => new Promise<number>((resolve) => { release = resolve }))
    const flight = new SingleFlight()
    const first = performAdminWrite({ flight, scopeKey: key, live: () => live(key), job, hooks: h })
    const second = await performAdminWrite({ flight, scopeKey: key, live: () => live(key), job, hooks: h })
    expect(second).toBeNull()
    expect(job).toHaveBeenCalledTimes(1)
    release(3)
    expect(await first).toMatchObject({ ok: true, value: 3 })
    const again = await performAdminWrite({ flight, scopeKey: key, live: () => live(key), job: async () => 4, hooks: h })
    expect(again).toMatchObject({ ok: true, value: 4 })
  })

  it('a different group, account or session sharing the control completes nothing for the old one', async () => {
    for (const next of [adminScopeKey('thr_2', 'usr_a', 'bnd_1'), adminScopeKey('thr_1', 'usr_b', 'bnd_1'), adminScopeKey('thr_1', 'usr_a', 'bnd_2'), adminScopeKey('thr_1', 'usr_a', null)]) {
      const { h, log } = hooks<unknown>()
      const state = live(key)
      const result = await performAdminWrite({
        flight: new SingleFlight(), scopeKey: key, live: () => state,
        job: async () => { state.threadId = next; state.epoch += 1; throw failure(500) }, hooks: h,
      })
      expect(result).toBeNull()
      expect(log).toEqual(['pending:true', 'notice:null'])
    }
  })

  it('an unmounted control completes nothing', async () => {
    const { h, log } = hooks<unknown>()
    const state = live(key)
    const result = await performAdminWrite({ flight: new SingleFlight(), scopeKey: key, live: () => state, job: async () => { state.mounted = false; return 1 }, hooks: h })
    expect(result).toBeNull()
    expect(log).toEqual(['pending:true', 'notice:null'])
  })

  it('runAdminWrite sends its job once even when it fails', async () => {
    const job = vi.fn(async () => { throw new Error('offline') })
    expect(await runAdminWrite(job)).toMatchObject({ ok: false, outcome: 'uncertain' })
    expect(job).toHaveBeenCalledTimes(1)
  })

  it('scope keys differ by thread, account and session', () => {
    const keys = new Set([adminScopeKey('t1', 'a', 'b'), adminScopeKey('t2', 'a', 'b'), adminScopeKey('t1', 'c', 'b'), adminScopeKey('t1', 'a', 'd'), adminScopeKey('t1', 'a', null)])
    expect(keys.size).toBe(5)
  })
})

describe('every Web call carries the rendered session boundary, and none is sent without it', () => {
  const scope: AdultScope = { threadId: 'thr_1', viewer: 'usr_a', boundary: 'b'.repeat(22) }
  const api = () => {
    const sent: { name: string; input: unknown }[] = []
    const record = (name: string) => async (input: unknown) => { sent.push({ name, input }); return {} as never }
    const fake = {
      people: record('people'), create: record('create'), add: record('add'), remove: record('remove'), rename: record('rename'), setMode: record('setMode'), leave: record('leave'),
    } as unknown as AdultGroupApi
    return { fake, sent }
  }

  it('puts the boundary and only the documented fields on each admin and member call', async () => {
    const { fake, sent } = api()
    await adultCalls.people(fake, scope)
    await adultCalls.add(fake, scope, ['u1', 'u2'])
    await adultCalls.remove(fake, scope, 'ref_1')
    await adultCalls.rename(fake, scope, 'Sunday crew')
    await adultCalls.setMode(fake, scope, 'announcement')
    await adultCalls.leave(fake, scope)
    const chatBoundary = 'b'.repeat(22)
    expect(sent).toEqual([
      { name: 'people', input: { chatBoundary } },
      { name: 'add', input: { threadId: 'thr_1', userIds: ['u1', 'u2'], chatBoundary } },
      { name: 'remove', input: { threadId: 'thr_1', memberRef: 'ref_1', chatBoundary } },
      { name: 'rename', input: { threadId: 'thr_1', name: 'Sunday crew', chatBoundary } },
      { name: 'setMode', input: { threadId: 'thr_1', mode: 'announcement', chatBoundary } },
      { name: 'leave', input: { threadId: 'thr_1', chatBoundary } },
    ])
  })

  it('sends nothing at all when the page rendered no boundary, and that is a definite refusal that re-reads', async () => {
    const { fake, sent } = api()
    const bare: AdultScope = { ...scope, boundary: null }
    const empty: AdultScope = { ...scope, boundary: '' }
    for (const s of [bare, empty]) {
      for (const call of [
        () => adultCalls.people(fake, s), () => adultCalls.add(fake, s, ['u1']), () => adultCalls.remove(fake, s, 'r'),
        () => adultCalls.rename(fake, s, 'n'), () => adultCalls.setMode(fake, s, 'chat'), () => adultCalls.leave(fake, s),
      ]) {
        expect(() => call()).toThrow(MissingBoundary)
        const result = await runAdminWrite(async () => call())
        expect(result).toMatchObject({ ok: false, outcome: 'refused', reconcile: true, message: D.sessionChanged })
        expect(D.sessionChanged).toMatch(/nothing was changed/i)
      }
    }
    expect(sent).toEqual([])
  })

  it('a session change answered with 401 says nothing was changed and re-reads', () => {
    expect(adminFailure(failure(401, 'session_changed'))).toMatchObject({ message: D.sessionChanged, reconcile: true })
  })
})
