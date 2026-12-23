import { ApiError } from '@/lib/api'

export const ADULT_GROUP_NAME_MAX = 60
export const ADULT_GROUP_MEMBERS_MAX = 100
export const ADULT_GROUP_SELECTION_MAX = ADULT_GROUP_MEMBERS_MAX - 1

export interface AdultGroupPerson { userId: string; name: string; username: string | null; photoUrl: string | null }
export interface NewGroupPeople { people: AdultGroupPerson[] }
export interface NewGroupInput { requestId: string; name: string; userIds: string[] }
export interface NewGroupResult { threadId: string; created: boolean }
export interface AddGroupResult { memberCount: number }

export type AdultGroupOutcome = 'refused' | 'selection_gone' | 'unavailable' | 'busy_rollback' | 'uncertain' | 'closed'

const OPEN_REASONS = new Set(['still_running', 'outcome_unknown', 'key_reused'])
const BUSY_REASONS = new Set(['adult_groups_busy', 'deletion_busy'])

export function classifyAdultGroupError(error: unknown): AdultGroupOutcome {
  if (!(error instanceof ApiError)) return 'uncertain'
  const { status, reason } = error
  if (status === 503) return reason !== undefined && BUSY_REASONS.has(reason) ? 'busy_rollback' : 'uncertain'
  if (status === 403 && reason === 'adult_groups_unavailable') return 'unavailable'
  if (status === 404) return 'selection_gone'
  if (status === 409 && OPEN_REASONS.has(reason ?? '')) return 'uncertain'
  if (status === 409) return reason === 'request_closed' ? 'closed' : 'refused'
  if (status >= 400 && status < 500) return 'refused'
  return 'uncertain'
}

export function validGroupName(text: string): string | null {
  const name = text.trim()
  return name.length >= 1 && name.length <= ADULT_GROUP_NAME_MAX ? name : null
}
