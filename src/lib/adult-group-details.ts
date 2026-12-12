import { ADULT_GROUP_NAME_MAX, classifyAdultGroupError, validGroupName as validName, type AdultGroupOutcome } from '@/lib/adult-group'
import type { AdultGroupApi } from '@/lib/adult-group-api'
import { ADULT_GROUP_COPY } from '@/lib/format'
import { mayComplete, type SingleFlight } from '@/lib/group-mode'

export const ADULT_GROUP_KIND = 'adult_group'

export const isAdultGroup = (kind: unknown): boolean => kind === ADULT_GROUP_KIND

export const ADULT_GROUP_DETAILS_COPY = {
  nameRequired: 'Enter a group name.',
  nameTooLong: 'Use {max} characters or fewer.',
  renamed: 'Renamed.',
  added: 'Done. The group now has {n} members.',
  removed: 'Removed.',
  removeConfirm: 'Remove {name} from the group?',
  saved: 'Saved.',
  selectSome: 'Select at least one person.',
  peopleFailed: 'Couldn’t load your connections.',
  eligibility: 'Someone you chose is no longer available. You can refresh the list and choose again.',
  refused: 'That didn’t go through. Nothing changed.',
  notAdmin: 'Only the admin can change this.',
  full: 'The group is full.',
  limited: 'Too many changes. Try again later.',
  busy: 'The group is busy right now. Nothing changed. You can try again.',
  groupChanged: 'This group changed. The page now shows what is saved.',
  sessionChanged: 'My session changed, so nothing was changed. The page now shows what is saved.',
  uncertain: 'Couldn’t confirm that change. The page now shows what is saved, and you can check and try again.',
  members: 'Members',
  manage: 'Manage',
} as const

export type AdminKind = 'add' | 'other'

export type AdminResult<T> =
  | { ok: true; value: T }
  | { ok: false; outcome: AdultGroupOutcome; message: string; reconcile: boolean }

const reasonOf = (error: unknown): string | undefined => (typeof error === 'object' && error !== null ? (error as { reason?: string }).reason : undefined)
const statusOf = (error: unknown): number | undefined => (typeof error === 'object' && error !== null ? (error as { status?: number }).status : undefined)

export interface AdultScope { threadId: string; viewer: string; boundary: string | null }

export class MissingBoundary extends Error {
  constructor() {
    super('missing session boundary')
  }
}

const need = (scope: AdultScope): string => {
  if (!scope.boundary) throw new MissingBoundary()
  return scope.boundary
}

export const adultCalls = {
  people: (api: AdultGroupApi, scope: AdultScope) => api.people({ chatBoundary: need(scope) }),
  add: (api: AdultGroupApi, scope: AdultScope, userIds: string[]) => api.add({ threadId: scope.threadId, userIds, chatBoundary: need(scope) }),
  remove: (api: AdultGroupApi, scope: AdultScope, memberRef: string) => api.remove({ threadId: scope.threadId, memberRef, chatBoundary: need(scope) }),
  rename: (api: AdultGroupApi, scope: AdultScope, name: string) => api.rename({ threadId: scope.threadId, name, chatBoundary: need(scope) }),
  setMode: (api: AdultGroupApi, scope: AdultScope, mode: 'chat' | 'announcement') => api.setMode({ threadId: scope.threadId, mode, chatBoundary: need(scope) }),
  leave: (api: AdultGroupApi, scope: AdultScope) => api.leave({ threadId: scope.threadId, chatBoundary: need(scope) }),
}

export function adminFailure(error: unknown, kind: AdminKind = 'other'): Extract<AdminResult<never>, { ok: false }> {
  const C = ADULT_GROUP_DETAILS_COPY
  if (error instanceof MissingBoundary) return { ok: false, outcome: 'refused', message: C.sessionChanged, reconcile: true }
  const outcome = classifyAdultGroupError(error)
  if (outcome === 'busy_rollback') return { ok: false, outcome, message: C.busy, reconcile: false }
  if (outcome === 'uncertain') return { ok: false, outcome, message: C.uncertain, reconcile: true }
  if (outcome === 'unavailable') return { ok: false, outcome, message: ADULT_GROUP_COPY.addUnavailable, reconcile: false }
  const status = statusOf(error)
  const reason = reasonOf(error)
  if (status === 404) return kind === 'add'
    ? { ok: false, outcome, message: C.eligibility, reconcile: false }
    : { ok: false, outcome, message: C.groupChanged, reconcile: true }
  if (status === 403) return { ok: false, outcome, message: C.notAdmin, reconcile: true }
  if (status === 401) return { ok: false, outcome, message: C.sessionChanged, reconcile: true }
  if (reason === 'group_full') return { ok: false, outcome, message: C.full, reconcile: false }
  if (status === 429 || reason === 'rate_limited') return { ok: false, outcome, message: C.limited, reconcile: false }
  return { ok: false, outcome, message: C.refused, reconcile: false }
}

export async function runAdminWrite<T>(job: () => Promise<T>, kind: AdminKind = 'other'): Promise<AdminResult<T>> {
  try {
    return { ok: true, value: await job() }
  } catch (error) {
    return adminFailure(error, kind)
  }
}

export function renameCheck(raw: string): { ok: true; name: string } | { ok: false; message: string } {
  const name = validName(raw)
  if (name) return { ok: true, name }
  return { ok: false, message: raw.trim() ? ADULT_GROUP_DETAILS_COPY.nameTooLong.replace('{max}', String(ADULT_GROUP_NAME_MAX)) : ADULT_GROUP_DETAILS_COPY.nameRequired }
}

export function toggled(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
}

export const addedMessage = (memberCount: unknown): string =>
  typeof memberCount === 'number' && Number.isFinite(memberCount) ? ADULT_GROUP_DETAILS_COPY.added.replace('{n}', String(memberCount)) : ADULT_GROUP_DETAILS_COPY.saved

export interface AdultMemberFacts { ref: string | null; admin: boolean }

export function adultMember(member: unknown): AdultMemberFacts {
  const m = (typeof member === 'object' && member !== null ? member : {}) as { ref?: unknown; admin?: unknown }
  return { ref: typeof m.ref === 'string' && m.ref ? m.ref : null, admin: m.admin === true }
}

export function viewerIsAdmin(thread: unknown): boolean {
  return typeof thread === 'object' && thread !== null && (thread as { admin?: unknown }).admin === true
}

export interface AdultControls { rename: boolean; remove: boolean; posting: boolean; add: boolean; leave: boolean }

export function adultControls(input: { admin: boolean; canLeave: boolean }): AdultControls {
  return { rename: input.admin, remove: input.admin, posting: input.admin, add: input.admin, leave: input.canLeave }
}

export function adminScopeKey(threadId: string, viewer: string, boundary: string | null): string {
  return `${threadId}:${viewer}:${boundary ?? ''}`
}

export interface AdminLive { threadId: string; boundary: string | null; epoch: number; mounted: boolean }

export interface AdminHooks<T> {
  setPending: (pending: boolean) => void
  setNotice: (message: string | null) => void
  onDone: (value: T) => string | void
  notifyDone: (message: string) => void
  reconcile: () => void
}

export async function performAdminWrite<T>(input: {
  flight: SingleFlight
  scopeKey: string
  live: () => AdminLive
  job: () => Promise<T>
  kind?: AdminKind
  hooks: AdminHooks<T>
}): Promise<AdminResult<T> | null> {
  const { flight, scopeKey, live, job, kind = 'other', hooks } = input
  if (!flight.begin()) return null
  const started = { threadId: scopeKey, boundary: null as string | null, epoch: live().epoch }
  hooks.setPending(true)
  hooks.setNotice(null)
  try {
    const result = await runAdminWrite(job, kind)
    if (!mayComplete(started, live())) return null
    if (result.ok) {
      const done = hooks.onDone(result.value)
      if (typeof done === 'string') hooks.notifyDone(done)
      hooks.reconcile()
    } else {
      hooks.setNotice(result.message)
      if (result.reconcile) hooks.reconcile()
    }
    return result
  } finally {
    flight.end()
    if (mayComplete(started, live())) hooks.setPending(false)
  }
}
