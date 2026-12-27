"use client"
import Link from 'next/link'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { addCourt, setHours } from '@/api/sdk.gen'
import type { Court, HoursState } from '@/api/types.gen'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBack, EpButton } from '@/components/emerald/controls'
import { TextField } from '@/components/ui/field'
import { OFFERINGS_COPY as C } from '@/lib/format'
import { blocksToCells, cellKey, cellsToBlocks, DAY_ORDER, GRID_END, GRID_START, hoursWords, presetCells } from '@/lib/offerings-hours'
import { STEP_ORDER, stepHref, type OfferingKind } from '@/lib/offerings'
import { StepError } from './offerings-flow'
import { cn } from '@/lib/utils'
import { GapPicker } from '../coaching/gap/gap-wheels'

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function HoursGrid({ cells, onCells }: { cells: Set<string>; onCells: (cells: Set<string>) => void }) {
  const painting = useRef<boolean | null>(null)
  const paint = (key: string, value: boolean) => {
    if (cells.has(key) === value) return
    const next = new Set(cells)
    if (value) next.add(key)
    else next.delete(key)
    onCells(next)
  }
  const hours: number[] = []
  for (let h = GRID_START; h < GRID_END; h++) hours.push(h)
  return (
    <div className="overflow-x-auto" onPointerUp={() => { painting.current = null }} onPointerLeave={() => { painting.current = null }}>
      <div className="grid min-w-[340px] gap-1" style={{ gridTemplateColumns: `2.2rem repeat(7, 1fr)` }} role="group" aria-label={C.hoursTitle}>
        <span />
        {DAY_ORDER.map((day) => (
          <span key={day} className="py-1 text-center text-[11px] font-semibold text-[#61686B]">{DAY_SHORT[day]}</span>
        ))}
        {hours.map((hour) => (
          <div key={hour} className="contents">
            <span className="py-1 pr-1 text-right text-[11px] text-[#61686B]">{hour % 12 === 0 ? 12 : hour % 12}{hour < 12 ? 'a' : 'p'}</span>
            {DAY_ORDER.map((day) => {
              const key = cellKey(day, hour)
              const on = cells.has(key)
              return (
                <button key={key} type="button" aria-pressed={on} aria-label={`${DAY_SHORT[day]} ${hour}:00`} data-log="setup.offerings.hour"
                  onPointerDown={(e) => { e.preventDefault(); painting.current = !on; paint(key, !on) }}
                  onPointerEnter={() => { if (painting.current !== null) paint(key, painting.current) }}
                  className={cn('h-8 rounded-[6px] border', on ? 'border-[#426D57] bg-[#426D57]' : 'border-[#E3E8E6] bg-white')} />
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

export function HoursStep({ forOffering, state, courts, next }: { forOffering: OfferingKind; state: HoursState; courts: Court[]; next?: string | null }) {
  const router = useRouter()
  const coach = forOffering === 'coach'
  const [initial] = useState(() => blocksToCells(state.hours))
  const [cells, setCells] = useState<Set<string>>(initial.cells)
  const [courtId, setCourtId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [courtName, setCourtName] = useState('')
  const [known, setKnown] = useState(courts)
  const [gap, setGap] = useState(state.gapMinutes)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = () => {
    router.replace(stepHref(forOffering, 'pay', next))
    router.refresh()
  }
  const save = async () => {
    if (busy) return
    if (cells.size === 0) { setError(C.hoursRequired); return }
    if (!courtId) { setError(C.courtRequired); return }
    setBusy(true)
    try {
      const kept = initial.outside.map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime, courtId: h.courtId }))
      await send(setHours, { body: { gapMinutes: gap, hours: [...cellsToBlocks(cells, courtId), ...kept] } })
      setError(null)
      go()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const add = async () => {
    const name = courtName.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      const created = await send(addCourt, { body: { name } })
      setKnown((prev) => [...prev, created])
      setCourtId(created.id)
      setCourtName('')
      setAdding(false)
      setError(null)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }
  const n = STEP_ORDER.indexOf('hours')
  const words = hoursWords(cells)
  return (
    <EmeraldPage tone="bar" title={C.hoursTitle} back={<EpBack href={stepHref(forOffering, 'offer', next)} label={C.back} />}
      footer={(
        <div className="border-t border-emerald-pearl-line px-4 py-3">
          <EpButton variant="primary" disabled={busy} aria-busy={busy || undefined} data-log="setup.offerings.next" onClick={() => void save()} className="w-full">{C.next}</EpButton>
        </div>
      )}>
      <div className="space-y-4">
        <div>
          <p className="text-[13px] text-[#61686B]">{C.stepOf.replace('{n}', String(n + 1))}</p>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#E3E8E6]" aria-hidden="true">
            <div className="h-full rounded-full bg-[#426D57]" style={{ width: `${((n + 1) / STEP_ORDER.length) * 100}%` }} />
          </div>
        </div>
        <p className="text-[15px] text-[#61686B]">{C.hoursHint}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" data-log="setup.offerings.presetWeekdays" onClick={() => { setCells(presetCells([1, 2, 3, 4, 5], 15, 20)); setError(null) }}
            className="inline-flex min-h-11 items-center rounded-full border border-[#CCDCD3] bg-white px-4 text-[15px] font-semibold text-[#1D2124]">{C.presetWeekdays}</button>
          <button type="button" data-log="setup.offerings.presetSaturday" onClick={() => { setCells(presetCells([6], 8, 12)); setError(null) }}
            className="inline-flex min-h-11 items-center rounded-full border border-[#CCDCD3] bg-white px-4 text-[15px] font-semibold text-[#1D2124]">{C.presetSaturday}</button>
          <button type="button" data-log="setup.offerings.clearHours" onClick={() => { setCells(new Set()); setError(null) }}
            className="inline-flex min-h-11 items-center rounded-full border border-[#CCDCD3] bg-white px-4 text-[15px] font-semibold text-[#1D2124]">{C.clearHours}</button>
        </div>
        <HoursGrid cells={cells} onCells={(c) => { setCells(c); setError(null) }} />
        {words && <p className="text-[15px] font-semibold text-[#1D2124]">{words}</p>}
        {initial.outside.length > 0 && <p className="text-[13px] text-[#61686B]">{C.outsideKept}</p>}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[17px] font-bold text-[#1D2124]">{C.courtsTitle}</h2>
            <Link href="/settings/coaching/courts" data-log="setup.offerings.moreCourts" className="text-[15px] font-semibold text-[#426D57]">{C.moreCourts}</Link>
          </div>
          <div className="space-y-1 rounded-[16px] bg-white p-3" role="radiogroup" aria-label={C.courtsTitle}>
            {known.map((court) => (
              <label key={court.id} className="flex min-h-11 cursor-pointer items-center gap-3 text-[17px] text-[#1D2124]">
                <input type="radio" name="setup-court" checked={courtId === court.id} onChange={() => { setCourtId(court.id); setError(null) }} className="h-5 w-5 shrink-0 accent-[#426D57]" />
                <span className="min-w-0 flex-1 truncate">{court.name}</span>
              </label>
            ))}
            {!adding && (
              <button type="button" data-log="setup.offerings.addCourt" onClick={() => setAdding(true)}
                className="flex min-h-11 items-center text-[15px] font-semibold text-[#426D57]">{C.addCourt}</button>
            )}
            {adding && (
              <div className="flex gap-2 py-1">
                <div className="min-w-0 flex-1"><TextField label={C.addCourt} value={courtName} onChange={(e) => setCourtName(e.target.value)} /></div>
                <EpButton variant="primary" disabled={busy || !courtName.trim()} data-log="setup.offerings.addCourtSave" onClick={() => void add()}>{C.addButton}</EpButton>
              </div>
            )}
          </div>
          <p className="text-[13px] text-[#61686B]">{C.courtsHint}</p>
        </div>
        <div className="space-y-2">
          <h2 className="text-[17px] font-bold text-[#1D2124]">{coach ? C.gapLessons : C.gapSessions}</h2>
          <GapPicker value={gap} session={!coach} onPick={setGap} />
        </div>
        {error && <StepError text={error} />}
      </div>
    </EmeraldPage>
  )
}
