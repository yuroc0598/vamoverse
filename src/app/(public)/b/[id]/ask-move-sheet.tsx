"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { createBookingMoveRequest, getBookingMoveTargets, type MoveTargetsV4 } from '@/lib/moves-api'
import { MOVE_ASK_COPY, MOVE_REASON_LABELS, askCurrentCounts, askSentLine, askSheetTitle, askTermsLine, changeBanner, plannedAskCharge, rescheduleLead, seesThisLine, spanText } from '@/lib/move-format'
import { ChoiceRows, ReasonPicker } from '@/components/move-change'

export function AskMoveSheet({ bookingId, token, initial, coachFirst, sessionKind, currentStartsAt, currentEndsAt, currentPlace, timeZone, chargeCents, supersedes = null, supersedesAskedFor = null, onDone, onBack, nowDay }: {
  bookingId: string; token: string | null; initial: MoveTargetsV4; coachFirst: string; sessionKind: string
  currentStartsAt: string; currentEndsAt: string; currentPlace: string; timeZone: string; chargeCents: number | null; nowDay: string | null
  supersedes?: string | null; supersedesAskedFor?: string | null
  onDone: () => void; onBack: () => void
}) {
  const router = useRouter()
  const [targets, setTargets] = useState(initial)
  const [timeRef, setTimeRef] = useState<string | null>(null)
  const [placeOnly, setPlaceOnly] = useState(false)
  const [courtId, setCourtId] = useState<string | null>(() => initial.places.find((p) => p.name === currentPlace)?.courtId ?? null)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [ifDeclined, setIfDeclined] = useState<'keep' | 'cancel'>('keep')
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const hitting = sessionKind === 'hitting'
  const noun = hitting ? 'session' : 'lesson'
  const picked = targets.times.find((t) => t.ref === timeRef) ?? null
  const currentCourt = targets.places.find((p) => p.name === currentPlace)?.courtId ?? null
  const differs = picked !== null || (courtId !== null && courtId !== currentCourt)
  const asking = timeRef !== null || placeOnly

  async function submit() {
    if (!differs) return
    if (!reasonKey) {
      setMissing(true)
      return
    }
    setSending(true)
    try {
      await send(createBookingMoveRequest, {
        path: { bookingId },
        body: {
          version: targets.version,
          ...(picked ? { time: picked.ref } : {}),
          ...(courtId && courtId !== currentCourt ? { place: { courtId } } : {}),
          reasonKey, note: note || null, ifDeclined,
          ...(supersedes ? { supersedes } : {}),
        },
        headers: { 'X-Link-Token': token },
      }, newId())
      toast.success(askSentLine(coachFirst))
      onDone()
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        try {
          const fresh = await send(getBookingMoveTargets, { path: { bookingId }, headers: { 'X-Link-Token': token } })
          setTargets(fresh)
          if (timeRef && !fresh.times.some((t) => t.ref === timeRef)) setTimeRef(null)
          if (courtId && !fresh.places.some((p) => p.courtId === courtId)) setCourtId(fresh.places.find((p) => p.name === currentPlace)?.courtId ?? null)
        } catch {
          toast.error(error.message)
          return
        }
        setNotice('The request changed. Check it again.')
      } else if (error instanceof ApiError && error.code === 'unprocessable') {
        setMissing(true)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  if (!asking) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-semibold">{MOVE_ASK_COPY.reschedule}</p>
        <p className="text-sm text-muted-foreground">{rescheduleLead(coachFirst)}</p>
        {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
        <div className="space-y-4">
          {[...new Set(targets.times.map((t) => t.dayText))].map((day) => (
            <div key={day}>
              <h3 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{day}</h3>
              <ul className="space-y-2">
                {targets.times.filter((t) => t.dayText === day).map((t) => (
                  <li key={t.ref}>
                    <button type="button" onClick={() => { setTimeRef(t.ref); setPlaceOnly(false) }} className="min-h-11 w-full rounded-xl border p-3 text-left text-sm hover:border-clay-500">
                      <span className="block font-medium">{t.dayText} · {t.timeText}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <Button variant="outline" className="w-full" onClick={() => { setPlaceOnly(true); setTimeRef(null) }}>{MOVE_ASK_COPY.sameTimePlace}</Button>
        <Button variant="ghost" className="w-full" onClick={onBack}>{MOVE_ASK_COPY.back}</Button>
      </div>
    )
  }

  const terms = picked
    ? askTermsLine(coachFirst, picked.freeCancelUntil, timeZone, plannedAskCharge(picked, chargeCents), picked.chargedAtOnce, nowDay)
    : askTermsLine(coachFirst, targets.current.freeCancelUntil, timeZone, plannedAskCharge(targets.current, chargeCents), false, nowDay)
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold">{askSheetTitle(coachFirst, placeOnly && !picked, hitting)}</h2>
      {supersedes && supersedesAskedFor && <p className="text-sm text-muted-foreground">{changeBanner(supersedesAskedFor)}</p>}
      <div className="space-y-2 rounded-xl bg-gray-50 p-4 text-sm">
        <p className="font-medium">{coachFirst} has to accept first</p>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">Current time</span>
          <span className="text-right">{spanText(currentStartsAt, currentEndsAt, timeZone)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">New time</span>
          <span className="text-right">{picked ? `${picked.dayText} · ${picked.timeText}` : 'Same time'}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">Current place</span>
          <span className="text-right">{currentPlace}</span>
        </div>
        <p>{terms}</p>
        <p className="text-muted-foreground">{askCurrentCounts(placeOnly && !picked)}</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Place</p>
        <ChoiceRows name="Place" value={courtId} onPick={setCourtId}
          options={[...targets.places].sort((a, b) => (a.courtId === currentCourt ? -1 : b.courtId === currentCourt ? 1 : 0)).map((p) => ({ value: p.courtId, label: p.name }))} />
      </div>
      {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
      <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
        options={['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']} labels={MOVE_REASON_LABELS} seenBy={seesThisLine(coachFirst)} missing={missing} />
      <div className="space-y-2">
        <p className="text-sm font-medium">If {coachFirst} declines</p>
        <ChoiceRows name={`If ${coachFirst} declines`} value={ifDeclined} onPick={setIfDeclined}
          options={[{ value: 'keep' as const, label: `Keep the ${noun} as it is` }, { value: 'cancel' as const, label: `Cancel the ${noun}, at no charge` }]} />
      </div>
      <div className="grid gap-2">
        <Button disabled={!differs || sending} onClick={submit}>{supersedes ? 'Send new request' : `Ask ${coachFirst}`}</Button>
        <Button variant="outline" disabled={sending} onClick={() => { setTimeRef(null); setPlaceOnly(false) }}>{MOVE_ASK_COPY.back}</Button>
      </div>
    </div>
  )
}
