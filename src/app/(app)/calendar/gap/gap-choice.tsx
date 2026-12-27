'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { listAvailability, setLessonGap } from '@/api/sdk.gen'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { GAP_OPTIONS, GapController, type GapResponse, type GapSnapshot, type GapView } from '@/lib/calendar-gap'
import { cn } from '@/lib/utils'

export async function sendGap(name: 'availability.setGap' | 'availability.days', body: unknown): Promise<GapResponse | null> {
  const { gapMinutes, revision, range, chatBoundary } = body as { gapMinutes: number; revision: number; range?: { from: string; to: string }; chatBoundary: string | null }
  const headers = { 'X-Page-Session': chatBoundary }
  try {
    const data = name === 'availability.setGap'
      ? await send(setLessonGap, { body: { gapMinutes, revision, ...(range ? { range } : {}) }, headers })
      : await send(listAvailability, { query: { from: range?.from ?? '', to: range?.to ?? '' }, headers })
    return { status: 200, payload: { data } }
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, payload: { error: { message: error.message, details: error.details } } }
    return null
  }
}

export function GapChoice({ initial, today, chatBoundary }: { initial: GapSnapshot; today: string; chatBoundary: string | null }) {
  const [view, setView] = useState<GapView>({ snapshot: initial, phase: 'idle', note: null })
  const [controller] = useState(() => new GapController(initial, today, chatBoundary, sendGap, setView))

  useEffect(() => {
    controller.open()
    return () => controller.close()
  }, [controller])

  const { snapshot, phase, note } = view
  const locked = phase !== 'idle'
  return (
    <div className="space-y-3">
      <fieldset disabled={locked} aria-busy={phase === 'saving' || phase === 'checking'} className="md:overflow-hidden md:rounded-2xl md:border md:bg-white">
        <legend className="sr-only">{COACH_CALENDAR_COPY.gap}</legend>
        <div role="radiogroup" aria-label={COACH_CALENDAR_COPY.gap} className="grid max-md:overflow-hidden max-md:rounded-xl max-md:border max-md:border-[#e5e7eb] md:block md:divide-y">
          {GAP_OPTIONS.map((minutes) => {
            const selected = snapshot.gapMinutes === minutes
            return (
              <label key={minutes} className={cn('flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 text-[15px] max-md:leading-[1.35] md:justify-between md:rounded-none md:border-0 md:bg-transparent md:px-4 md:py-2 md:text-sm max-md:has-[:focus-visible]:outline max-md:has-[:focus-visible]:outline-2 max-md:has-[:focus-visible]:-outline-offset-2 max-md:has-[:focus-visible]:outline-[#9a3412] md:has-[:focus-visible]:ring-2 md:has-[:focus-visible]:ring-inset md:has-[:focus-visible]:ring-clay-600', selected ? 'border-[#c2410c] bg-[#fff1e8]' : 'border-[#e5e7eb] bg-white', locked && 'cursor-default opacity-70')}>
                <input type="radio" name="gap" value={minutes} checked={selected} onChange={() => void controller.choose(minutes)} className="sr-only" />
                <span aria-hidden className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border-[1.5px] md:hidden', selected ? 'border-[#c2410c] bg-[#c2410c] text-white' : 'border-[#9ca3af]')}>{selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
                <span className={cn(selected && 'md:font-semibold')}>{COACH_CALENDAR_COPY.gapOption.replace('{n}', String(minutes))}</span>
                <Check className={cn('h-5 w-5 text-clay-700 max-md:hidden', selected ? 'opacity-100' : 'opacity-0')} aria-hidden />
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
