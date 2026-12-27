"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { EP } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { updateThreadNotifications } from '@/api/sdk.gen'
import { GROUP_NOTIFY_COPY as N } from '@/lib/format'
import { choiceOf, MUTE_CHOICES, stateOf, TIER_CHOICES, type MuteChoice, type NotifyState, type NotifyTier } from '@/lib/group-notify'
import { cn } from '@/lib/utils'

export function NotificationsForm({ threadId, state: initial, choice: initialChoice, chatBoundary }: { threadId: string; state: NotifyState; choice: MuteChoice | null; chatBoundary: string | null }) {
  const router = useRouter()
  const [state, setState] = useState<NotifyState>(initial)
  const [choice, setChoice] = useState<MuteChoice | null>(initialChoice)
  const [choosing, setChoosing] = useState(initial === 'mute')
  const [pending, setPending] = useState(false)

  async function save(pick: { tier: NotifyTier } | { mute: MuteChoice }) {
    if (pending) return
    setPending(true)
    try {
      const result = await send(updateThreadNotifications, { path: { threadId }, body: 'tier' in pick ? { tier: pick.tier } : { mute: pick.mute }, headers: { 'X-Page-Session': chatBoundary } })
      setState(stateOf(result.notifyTier))
      setChoice(choiceOf(result.muteChoice))
      setChoosing(stateOf(result.notifyTier) === 'mute')
      toast.success(N.saved)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  const row = (selected: boolean) => cn('flex min-h-[48px] w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left text-[15px] font-semibold leading-[1.35] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green aria-disabled:text-emerald-pearl-readable',
    EP.text.title, selected ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-pearl-white' : 'border-emerald-pearl-jade-mint bg-emerald-pearl-pure-white hover:bg-emerald-pearl-pearl-white')
  const mark = (selected: boolean) => (
    <span aria-hidden className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px]', selected ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-secondary-text-on-white')}>
      {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
    </span>
  )
  return (
    <div className="space-y-4">
      <ul role="radiogroup" aria-label={N.title} className="grid gap-2">
        {TIER_CHOICES.map((c) => (
          <li key={c.value}>
            <button type="button" role="radio" aria-checked={state === c.value} aria-disabled={pending || undefined} data-log={`chatInfo.notify.${c.value}`} className={row(state === c.value)}
              onClick={() => { if (state !== c.value) void save({ tier: c.value }) }}>{mark(state === c.value)}<span>{c.label}</span></button>
          </li>
        ))}
        <li>
          <button type="button" role="radio" aria-checked={state === 'mute'} aria-controls="mute-choices" aria-disabled={pending || undefined} data-log="chatInfo.notify.mute" className={row(state === 'mute')}
            onClick={() => setChoosing((v) => !v)}>{mark(state === 'mute')}<span>{N.mute}</span></button>
        </li>
      </ul>
      {choosing && (
        <ul id="mute-choices" aria-label={N.mute} className="grid gap-2">
          {MUTE_CHOICES.map((c) => (
            <li key={c.value}>
              <button type="button" role="radio" aria-checked={state === 'mute' && choice === c.value} aria-disabled={pending || undefined} data-log={`chatInfo.notify.mute.${c.value}`} className={row(state === 'mute' && choice === c.value)} onClick={() => void save({ mute: c.value })}>{mark(state === 'mute' && choice === c.value)}<span>{c.label}</span></button>
            </li>
          ))}
        </ul>
      )}
      <p className={cn('text-sm', EP.text.secondary)}>{state === 'mute' ? N.lineMute : state === 'mentions' ? N.lineMentions : state === 'updates' ? N.lineUpdates : N.lineAll}</p>
      <p className={cn('text-sm', EP.text.secondary)}>{N.bookingsLine}</p>
    </div>
  )
}
