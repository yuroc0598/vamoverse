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
      <fieldset disabled={locked} aria-busy={phase === 'saving' || phase === 'checking'} className="overflow-hidden rounded-2xl border bg-white">
        <legend className="sr-only">{COACH_CALENDAR_COPY.gap}</legend>
        <div role="radiogroup" aria-label={COACH_CALENDAR_COPY.gap} className="divide-y">
          {GAP_OPTIONS.map((minutes) => (
            <label key={minutes} className={cn('flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-clay-600', locked && 'cursor-default opacity-70')}>
              <span className={cn(snapshot.gapMinutes === minutes && 'font-semibold')}>{COACH_CALENDAR_COPY.gapOption.replace('{n}', String(minutes))}</span>
              <input type="radio" name="gap" value={minutes} checked={snapshot.gapMinutes === minutes} onChange={() => void controller.choose(minutes)} className="peer sr-only" />
              <Check className="h-5 w-5 text-clay-700 opacity-0 peer-checked:opacity-100" aria-hidden />
            </label>
          ))}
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
