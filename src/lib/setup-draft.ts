import type { SetupKid } from '@/app/onboarding/setup-kids'
import type { SetupLevelValue } from '@/app/onboarding/setup-level'
import { ONBOARDING_COPY } from '@/lib/format'

export interface SetupRoles { parent: boolean; player: boolean; coach: boolean; hitter: boolean }

export interface SetupDraft {
  adult: boolean
  roles: SetupRoles
  name: string
  city: string
  level: SetupLevelValue
  kids: SetupKid[]
  goals: string[]
}

export type SetupStepKey = 'roles' | 'about' | 'kids' | 'goals' | 'next'

export interface SetupSave {
  how: 'later' | 'finish'
  key: string
  body: Record<string, unknown>
}

export type SetupOutcome<T> = { kind: 'saved'; done: T } | { kind: 'refused'; error: unknown } | { kind: 'unsure'; error: unknown }

interface Marked { status: number; reason?: string }

const keyOf = (userId: string) => `vv:setup:${userId}`
const saveKeyOf = (userId: string) => `vv:setup:saving:${userId}`
const goalsKeyOf = (userId: string) => `vv:setup:goals:${userId}`
const running = new Set<string>()

export function readSetupDraft(userId: string): SetupDraft | null {
  try {
    const raw = sessionStorage.getItem(keyOf(userId))
    const draft = raw ? (JSON.parse(raw) as SetupDraft) : null
    return draft && draft.roles && draft.level && Array.isArray(draft.kids) && Array.isArray(draft.goals) ? draft : null
  } catch {
    return null
  }
}

export function keepSetupDraft(userId: string, draft: SetupDraft | null): void {
  try {
    if (draft) sessionStorage.setItem(keyOf(userId), JSON.stringify(draft))
    else sessionStorage.removeItem(keyOf(userId))
  } catch {
    return
  }
}

export function keepNextGoals(userId: string, goals: string[]): void {
  try {
    sessionStorage.setItem(goalsKeyOf(userId), JSON.stringify(goals))
  } catch {
    return
  }
}

export function readNextGoals(userId: string): string[] {
  try {
    const goals: unknown = JSON.parse(sessionStorage.getItem(goalsKeyOf(userId)) ?? '[]')
    return Array.isArray(goals) ? goals.filter((one): one is string => typeof one === 'string') : []
  } catch {
    return []
  }
}

export type NextRow = 'find' | 'camps' | 'players' | 'tournaments' | 'groups' | 'finish' | 'share'

export function nextRowsFor(roles: SetupRoles, goals: string[]): NextRow[] {
  const coaches = roles.coach || roles.hitter
  const wants = (goal: string) => roles.player && goals.includes(goal)
  const rows: [NextRow, boolean][] = [
    ['find', roles.parent || roles.player || !coaches],
    ['camps', roles.parent],
    ['players', wants(ONBOARDING_COPY.goalPeople)],
    ['tournaments', wants(ONBOARDING_COPY.goalTournament)],
    ['groups', roles.player],
    ['finish', coaches],
    ['share', coaches],
  ]
  return rows.filter(([, shown]) => shown).map(([row]) => row)
}

export function stepsFor(roles: SetupRoles): SetupStepKey[] {
  return ['roles', 'about', ...(roles.parent ? ['kids' as const] : []), ...(roles.player ? ['goals' as const] : [])]
}

export function wishedPage(next: string | null): string | null {
  if (!next) return null
  const path = next.split(/[?#]/)[0]
  return ['/', '/messages', '/today', '/calendar', '/find', '/me', '/money'].includes(path) ? null : next
}

export function pageOfField(field: unknown): SetupStepKey | null {
  if (typeof field !== 'string') return null
  if (/^(level|displayName|city)/.test(field)) return 'about'
  if (/^kids/.test(field)) return 'kids'
  if (/^goals/.test(field)) return 'goals'
  return /^(adult|picks|roles)/.test(field) ? 'roles' : null
}

export function readSetupSave(userId: string): SetupSave | null {
  try {
    const raw = sessionStorage.getItem(saveKeyOf(userId))
    const save = raw ? (JSON.parse(raw) as SetupSave) : null
    return save && typeof save.key === 'string' && save.body && (save.how === 'later' || save.how === 'finish') ? save : null
  } catch {
    return null
  }
}

function keepSetupSave(userId: string, save: SetupSave | null): void {
  try {
    if (save) sessionStorage.setItem(saveKeyOf(userId), JSON.stringify(save))
    else sessionStorage.removeItem(saveKeyOf(userId))
  } catch {
    return
  }
}

const isMarked = (error: unknown): error is Marked => typeof error === 'object' && error !== null && typeof (error as Marked).status === 'number'

export function isRefusal(error: unknown): boolean {
  if (!isMarked(error) || error.status < 400 || error.status >= 500 || error.status === 408) return false
  return !['still_running', 'outcome_unknown', 'key_reused'].includes(error.reason ?? '')
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

export async function saveSetupOnce<T>(userId: string, save: SetupSave, ask: (save: SetupSave) => Promise<T>, wait: (ms: number) => Promise<void> = pause): Promise<SetupOutcome<T> | null> {
  if (running.has(userId)) return null
  running.add(userId)
  keepSetupSave(userId, save)
  try {
    for (let turn = 0; ; turn++) {
      try {
        const done = await ask(save)
        keepSetupSave(userId, null)
        return { kind: 'saved', done }
      } catch (error) {
        if (isRefusal(error)) {
          keepSetupSave(userId, null)
          return { kind: 'refused', error }
        }
        if (!isMarked(error) || error.reason !== 'still_running' || turn >= 14) return { kind: 'unsure', error }
        await wait(2000)
      }
    }
  } finally {
    running.delete(userId)
  }
}

export function campsHint(childNames: string[]): string {
  const [only, ...others] = childNames
  if (only === undefined) return ONBOARDING_COPY.nextCampsHintNone
  return others.length ? ONBOARDING_COPY.nextCampsHintMany : ONBOARDING_COPY.nextCampsHint.replace('{kid}', only.trim().split(/\s+/)[0] ?? only)
}
