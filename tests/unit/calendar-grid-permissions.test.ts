import { describe, expect, it } from 'vitest'
import { COURTLESS_REASON, gridPermissions } from '@/lib/calendar-grid/permissions'
import type { GridMeta } from '@/lib/calendar-grid/read'

type Gate = { allowed: boolean; blockedBy: string[] }
const gate = (allowed: boolean, blockedBy: string[] = []): Gate => ({ allowed, blockedBy })

const meta = (over: { create?: Gate; edit?: Gate; remove?: Gate; block?: boolean; courts?: { id: string; name: string }[]; prerequisite?: GridMeta['prerequisite'] } = {}) => {
  const courts = over.courts ?? []
  return {
    capabilities: { create: over.create ?? gate(false, [COURTLESS_REASON]), edit: over.edit ?? gate(false, [COURTLESS_REASON]), remove: over.remove ?? gate(false, [COURTLESS_REASON]), block: gate(true) },
    prerequisite: over.prerequisite ?? null,
    courts: { state: courts.length ? 'known' : 'confirmed_empty', orderedBy: 'name', list: courts },
    blockAllowed: over.block ?? true,
  } as unknown as Pick<GridMeta, 'capabilities' | 'prerequisite' | 'courts' | 'blockAllowed'>
}

const ACORN = [{ id: 'crt_1', name: 'Acorn Park' }]

describe('what the Day and Week grid may do', () => {
  it('with a court and every write allowed it is the full grid, exactly as before', () => {
    expect(gridPermissions(meta({ create: gate(true), edit: gate(true), remove: gate(true), courts: ACORN }))).toEqual({
      mode: 'full', mountable: true, make: true, save: true, editSpans: true, block: true, prompt: false,
    })
  })

  it('with no court and only that reason it is the courtless grid: mounted, Make available kept with the prompt, no save and no Edit or Remove', () => {
    expect(gridPermissions(meta())).toEqual({ mode: 'courtless', mountable: true, make: true, save: false, editSpans: false, block: true, prompt: true })
  })

  it('the reason must be exactly the court one, in all three gates: anything else keeps today’s list', () => {
    const mixed = ['length_missing', COURTLESS_REASON]
    for (const over of [
      { create: gate(false, mixed), edit: gate(false, mixed), remove: gate(false, mixed) },
      { create: gate(false, ['role_required', COURTLESS_REASON]), edit: gate(false, ['role_required', COURTLESS_REASON]), remove: gate(false, ['role_required', COURTLESS_REASON]) },
      { create: gate(false, [COURTLESS_REASON, 'length_missing']), edit: gate(false, [COURTLESS_REASON]), remove: gate(false, [COURTLESS_REASON]) },
      { create: gate(false, [COURTLESS_REASON]), edit: gate(false, [COURTLESS_REASON, 'x']), remove: gate(false, [COURTLESS_REASON]) },
      { create: gate(false, [COURTLESS_REASON]), edit: gate(false, [COURTLESS_REASON]), remove: gate(false, []) },
      { create: gate(false, [COURTLESS_REASON, COURTLESS_REASON]), edit: gate(false, [COURTLESS_REASON]), remove: gate(false, [COURTLESS_REASON]) },
      { create: gate(false, ['something_else']), edit: gate(false, ['something_else']), remove: gate(false, ['something_else']) },
      { create: gate(false), edit: gate(false), remove: gate(false) },
    ]) {
      expect(gridPermissions(meta(over)), JSON.stringify(over)).toMatchObject({ mode: 'read_only', mountable: false, make: false, save: false, editSpans: false, prompt: false })
    }
  })

  it('a court on the list, a prerequisite, or a half-open gate is never courtless', () => {
    expect(gridPermissions(meta({ courts: ACORN })).mode).toBe('read_only')
    expect(gridPermissions(meta({ prerequisite: { step: 'offer', reason: 'length_missing', role: 'private' } })).mode).toBe('read_only')
    expect(gridPermissions(meta({ create: gate(true), edit: gate(false, [COURTLESS_REASON]), remove: gate(false, [COURTLESS_REASON]) })).mode).toBe('read_only')
    expect(gridPermissions(meta({ create: gate(true), edit: gate(true), remove: gate(false, [COURTLESS_REASON]), courts: ACORN })).mode).toBe('read_only')
  })

  it('Block this time follows its own gate in every mode, and a missing or malformed capability fails closed', () => {
    expect(gridPermissions(meta({ block: false })).block).toBe(false)
    expect(gridPermissions(meta({ create: gate(true), edit: gate(true), remove: gate(true), courts: ACORN, block: false })).block).toBe(false)
    const broken = { capabilities: {}, prerequisite: null, courts: { state: 'confirmed_empty', orderedBy: 'name', list: [] }, blockAllowed: true } as unknown as Parameters<typeof gridPermissions>[0]
    expect(gridPermissions(broken)).toMatchObject({ mode: 'read_only', mountable: false })
    const junk = { capabilities: { create: { allowed: 'yes', blockedBy: 'courts_none_listed' }, edit: null, remove: undefined }, prerequisite: null, courts: { list: [] }, blockAllowed: true } as unknown as Parameters<typeof gridPermissions>[0]
    expect(gridPermissions(junk).mode).toBe('read_only')
  })

  it('the reason string is the server’s', () => {
    expect(COURTLESS_REASON).toBe('courts_none_listed')
  })
})
