'use client'

import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { apiUrl } from '@/lib/client/api'
import { activityHeaders, newId } from '@/lib/client/activity'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { GAP_OPTIONS, gapOutcome, readSnapshot, type GapMinutes, type GapResponse, type GapSnapshot } from '@/lib/calendar-gap'
import { cn } from '@/lib/utils'

type Phase = 'idle' | 'saving' | 'checking' | 'unconfirmed'

type Note = { tone: 'saved' | 'conflict' | 'error'; text: string }

async function send(name: string, body: unknown): Promise<GapResponse | null> {
  try {
    const response = await fetch(apiUrl(`/api/commands/${name}`), {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...activityHeaders(newId()) }, body: JSON.stringify(body),
    })
    return { status: response.status, payload: await response.json().catch(() => ({})) }
  } catch {
    return null
  }
}

export function GapChoice({ initial, today }: { initial: GapSnapshot; today: string }) {
  const [snapshot, setSnapshot] = useState(initial)
  const [phase, setPhase] = useState<Phase>('idle')
  const [note, setNote] = useState<Note | null>(null)
  const generation = useRef(0)

  useEffect(() => () => { generation.current += 1 }, [])

  async function recheck(ticket: number, known: GapSnapshot) {
    setPhase('checking')
    const current = readSnapshot(await send('availability.days', { from: today, to: today }), known)
    if (ticket !== generation.current) return
    if (current) {
      setSnapshot(current)
      setNote({ tone: 'error', text: COACH_CALENDAR_COPY.gapUnconfirmed })
      setPhase('idle')
    } else {
      setNote({ tone: 'error', text: COACH_CALENDAR_COPY.gapUnavailable })
      setPhase('unconfirmed')
    }
  }

  async function choose(value: GapMinutes) {
    if (phase !== 'idle' || value === snapshot.gapMinutes) return
    generation.current += 1
    const ticket = generation.current
    const sent = snapshot
    setPhase('saving')
    setNote(null)
    const outcome = gapOutcome(await send('availability.setGap', { gapMinutes: value, revision: sent.revision, range: { from: today, to: today } }), sent, value)
    if (ticket !== generation.current) return
    if (outcome.kind === 'saved') {
      setSnapshot(outcome.snapshot)
      setNote({ tone: 'saved', text: COACH_CALENDAR_COPY.gapSaved })
      setPhase('idle')
    } else if (outcome.kind === 'stale') {
      setSnapshot(outcome.snapshot)
      setNote({ tone: 'conflict', text: outcome.message })
      setPhase('idle')
    } else if (outcome.kind === 'refused') {
      setNote({ tone: 'error', text: outcome.message })
      setPhase('idle')
    } else {
      await recheck(ticket, sent)
    }
  }

  const locked = phase !== 'idle'
  return (
    <div className="space-y-3">
      <fieldset disabled={locked} aria-busy={phase === 'saving' || phase === 'checking'} className="overflow-hidden rounded-2xl border bg-white">
        <legend className="sr-only">{COACH_CALENDAR_COPY.gap}</legend>
        <div role="radiogroup" aria-label={COACH_CALENDAR_COPY.gap} className="divide-y">
          {GAP_OPTIONS.map((minutes) => (
            <label key={minutes} className={cn('flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-clay-600', locked && 'cursor-default opacity-70')}>
              <span className={cn(snapshot.gapMinutes === minutes && 'font-semibold')}>{COACH_CALENDAR_COPY.gapOption.replace('{n}', String(minutes))}</span>
              <input type="radio" name="gap" value={minutes} checked={snapshot.gapMinutes === minutes} onChange={() => void choose(minutes)} className="peer sr-only" />
              <Check className="h-5 w-5 text-clay-700 opacity-0 peer-checked:opacity-100" aria-hidden />
            </label>
          ))}
        </div>
      </fieldset>
      {note && (
        <p role={note.tone === 'saved' ? 'status' : 'alert'} className={cn('px-1 text-sm', note.tone === 'saved' ? 'text-muted-foreground' : 'text-red-700')}>{note.text}</p>
      )}
      {phase === 'unconfirmed' && (
        <button type="button" onClick={() => void recheck(++generation.current, snapshot)} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-[#9a3412] hover:bg-[#fff2e9]">{COACH_CALENDAR_COPY.gapCheck}</button>
      )}
    </div>
  )
}
