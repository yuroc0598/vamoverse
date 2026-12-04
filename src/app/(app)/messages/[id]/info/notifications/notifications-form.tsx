"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { call } from '@/lib/client/api'
import { GROUP_NOTIFY_COPY as N } from '@/lib/format'
import { choiceOf, MUTE_CHOICES, notifyInput, stateOf, TIER_CHOICES, type MuteChoice, type NotifyState, type NotifyTier } from '@/lib/group-notify'
import { cn } from '@/lib/utils'

export function NotificationsForm({ threadId, state: initial, choice: initialChoice }: { threadId: string; state: NotifyState; choice: MuteChoice | null }) {
  const router = useRouter()
  const [state, setState] = useState<NotifyState>(initial)
  const [choice, setChoice] = useState<MuteChoice | null>(initialChoice)
  const [choosing, setChoosing] = useState(initial === 'mute')
  const [pending, setPending] = useState(false)

  async function save(pick: { tier: NotifyTier } | { mute: MuteChoice }) {
    if (pending) return
    setPending(true)
    try {
      const result = await call('messages.notify', notifyInput(threadId, pick))
      setState(stateOf(result.notifyTier))
      setChoice(choiceOf(result.muteChoice))
      setChoosing(stateOf(result.notifyTier) === 'mute')
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  const row = (selected: boolean) => cn('flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-medium hover:bg-gray-50 aria-disabled:opacity-60', selected && 'bg-clay-50')
  const tick = <span className="text-clay-600" aria-hidden>✓</span>
  return (
    <div className="space-y-5">
      <ul role="radiogroup" aria-label={N.title} className="divide-y overflow-hidden rounded-2xl border bg-white">
        {TIER_CHOICES.map((c) => (
          <li key={c.value}>
            <button type="button" role="radio" aria-checked={state === c.value} aria-disabled={pending || undefined} data-log={`chatInfo.notify.${c.value}`} className={row(state === c.value)}
              onClick={() => { if (state !== c.value) void save({ tier: c.value }) }}>{c.label}{state === c.value && tick}</button>
          </li>
        ))}
        <li>
          <button type="button" role="radio" aria-checked={state === 'mute'} aria-controls="mute-choices" aria-disabled={pending || undefined} data-log="chatInfo.notify.mute" className={row(state === 'mute')}
            onClick={() => setChoosing((v) => !v)}>{N.mute}{state === 'mute' && tick}</button>
        </li>
      </ul>
      {choosing && (
        <ul id="mute-choices" aria-label={N.mute} className="divide-y overflow-hidden rounded-2xl border bg-white">
          {MUTE_CHOICES.map((c) => (
            <li key={c.value}>
              <button type="button" role="radio" aria-checked={state === 'mute' && choice === c.value} aria-disabled={pending || undefined} data-log={`chatInfo.notify.mute.${c.value}`} className={row(state === 'mute' && choice === c.value)} onClick={() => void save({ mute: c.value })}>{c.label}{state === 'mute' && choice === c.value && tick}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
