import { GROUP_NOTIFY_COPY as N } from '@/lib/format'

export type NotifyTier = 'all' | 'mentions' | 'updates'
export type NotifyState = NotifyTier | 'mute'
export type MuteChoice = '1h' | '8h' | '1w' | 'always'

export const TIER_CHOICES: readonly { value: NotifyTier; label: string }[] = [
  { value: 'all', label: N.all },
  { value: 'mentions', label: N.mentions },
  { value: 'updates', label: N.updates },
]

export const MUTE_CHOICES: readonly { value: MuteChoice; label: string }[] = [
  { value: '1h', label: N.oneHour },
  { value: '8h', label: N.eightHours },
  { value: '1w', label: N.oneWeek },
  { value: 'always', label: N.always },
]

export function stateOf(value: unknown): NotifyState {
  return value === 'mentions' || value === 'updates' || value === 'mute' ? value : 'all'
}

export function choiceOf(value: unknown): MuteChoice | null {
  return value === '1h' || value === '8h' || value === '1w' || value === 'always' ? value : null
}

export function stateLabel(state: NotifyState, choice: MuteChoice | null = null): string {
  if (state === 'mentions') return N.mentions
  if (state === 'updates') return N.updates
  if (state === 'mute') {
    const picked = MUTE_CHOICES.find((c) => c.value === choice)
    return picked ? N.mutedFor.replace('{duration}', picked.label) : N.muted
  }
  return N.all
}

export function notifyInput(threadId: string, pick: { tier: NotifyTier } | { mute: MuteChoice }): { threadId: string; tier: NotifyTier } | { threadId: string; mute: MuteChoice } {
  return 'tier' in pick ? { threadId, tier: pick.tier } : { threadId, mute: pick.mute }
}
