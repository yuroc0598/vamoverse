'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { apiUrl } from '@/lib/client/api'
import { activityHeaders, newId } from '@/lib/client/activity'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { GAP_OPTIONS, GapController, normalizedPayload, type GapResponse, type GapSnapshot, type GapView } from '@/lib/calendar-gap'
import { cn } from '@/lib/utils'

async function send(name: string, body: unknown): Promise<GapResponse | null> {
  try {
    const response = await fetch(apiUrl(`/api/commands/${name}`), {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...activityHeaders(newId()) }, body: JSON.stringify(body),
    })
    return { status: response.status, payload: normalizedPayload(await response.json().catch(() => null)) }
  } catch {
    return null
  }
}

export function GapChoice({ initial, today, chatBoundary }: { initial: GapSnapshot; today: string; chatBoundary: string | null }) {
  const [view, setView] = useState<GapView>({ snapshot: initial, phase: 'idle', note: null })
  const [controller] = useState(() => new GapController(initial, today, chatBoundary, send, setView))

  useEffect(() => {
    controller.open()
    return () => controller.close()
  }, [controller])

  const { snapshot, phase, note } = view
  const locked = phase !== 'idle'
  return (
    <div className="space-y-3">
      <fieldset disabled={locked} aria-busy={phase === 'saving' || phase === 'checking'}>
        <legend className="sr-only">{COACH_CALENDAR_COPY.gap}</legend>
        <div role="radiogroup" aria-label={COACH_CALENDAR_COPY.gap} className="grid gap-0.5">
          {GAP_OPTIONS.map((minutes) => {
            const selected = snapshot.gapMinutes === minutes
            return (
              <label key={minutes} className={cn('flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 text-[15px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[#9a3412]', selected ? 'border-[#c2410c] bg-[#fff1e8]' : 'border-[#e5e7eb] bg-white', locked && 'cursor-default opacity-70')}>
                <input type="radio" name="gap" value={minutes} checked={selected} onChange={() => void controller.choose(minutes)} className="sr-only" />
                <span aria-hidden className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border-[1.5px]', selected ? 'border-[#c2410c] bg-[#c2410c] text-white' : 'border-[#9ca3af]')}>{selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
                <span>{COACH_CALENDAR_COPY.gapOption.replace('{n}', String(minutes))}</span>
              </label>
            )
          })}
        </div>
      </fieldset>
      {note && (
        <p role={note.tone === 'saved' ? 'status' : 'alert'} className={cn('px-1 text-sm', note.tone === 'saved' ? 'text-muted-foreground' : 'text-red-700')}>{note.text}</p>
      )}
      {phase === 'unconfirmed' && (
        <button type="button" onClick={() => void controller.check()} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-[#9a3412] hover:bg-[#fff2e9]">{COACH_CALENDAR_COPY.gapCheck}</button>
      )}
    </div>
  )
}
