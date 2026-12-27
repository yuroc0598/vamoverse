"use client"
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { Sheet } from '@/components/sheet'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { coachMoveNow, createCoachMoveRequest, createDayMoveRequest, dayMoveNow, previewCoachMove, previewDayMove, type DayMoveWish, type MoveCard, type MovePreview, type MoveWish } from '@/lib/moves-api'
import { listCourts } from '@/api/sdk.gen'
import { MOVE_COACH_COPY, MOVE_REASON_LABELS, coachAskLabel, coachBookedHeading, coachBookedSeen, coachMovedNowLine, coachSentLine, firstName, monthDay, moveClashLine, previewChanges, refusalLine, sameChangeLine, spanText } from '@/lib/move-format'
import { addMinutesToTime, zonedParts } from '@/lib/time'
import { ChoiceRows, MoveChangeRows, ReasonPicker } from '@/components/move-change'

const COACH_REASONS = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']

export function coachNoun(sessionKind: string): string {
  if (sessionKind === 'hitting') return 'session'
  if (sessionKind === 'group' || sessionKind === 'semi_private' || sessionKind === 'tournament') return 'class'
  if (sessionKind === 'camp') return 'camp day'
  return 'lesson'
}

export function MovePreviewCard({ preview, timeZone, sessionKind }: { preview: MovePreview; timeZone: string; sessionKind: string }) {
  const camp = sessionKind === 'camp'
  const heading = coachBookedHeading(preview)
  const placeOnly = preview.dates.length > 0 && preview.dates.every((d) => previewChanges(d).join() === 'place')
  return (
    <div className="space-y-3 rounded-xl bg-gray-50 p-4">
      {heading && <p className="text-sm font-semibold">{heading}</p>}
      {preview.dates.length > 1 && <p className="text-sm text-muted-foreground">{sameChangeLine(preview.dates, timeZone)}</p>}
      {preview.dates.slice(0, 1).map((d, i) => (
        <MoveChangeRows key={i} date={{ changes: previewChanges(d), old: d.old, new: d.new, timezone: timeZone }} />
      ))}
      {preview.kind === 'class' && preview.booked.names.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">{MOVE_COACH_COPY.whosBooked}</summary>
          <ul className="mt-1 space-y-0.5 text-sm">{preview.booked.names.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </details>
      )}
      {preview.reasonNeeded && <p className="text-sm text-muted-foreground">{coachBookedSeen(preview, camp)}</p>}
      {preview.kind === 'one_on_one' && !preview.onlyInvited && (
        <p className="text-sm text-muted-foreground">{placeOnly ? 'Until then the current place counts.' : 'Until then the current time counts. Both times stay on the calendar as waiting.'}</p>
      )}
    </div>
  )
}

function ClashDialog({ preview, timeZone, mode, onBack, onAnyway, pending }: {
  preview: MovePreview; timeZone: string; mode: 'move' | 'ask'; onBack: () => void; onAnyway: () => void; pending: boolean
}) {
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{preview.clashes.length > 1 ? `You’re busy on ${preview.clashes.length} of these dates` : 'You’re busy then'}</h3>
      <ul className="space-y-1 text-sm text-muted-foreground">
        {preview.clashes.map((c, i) => <li key={i}>{moveClashLine(c.title, c.startsAt, c.endsAt, timeZone)}</li>)}
      </ul>
      <p className="text-sm">{mode === 'move' ? 'If you move it, both bookings stay and Calendar marks the clash.' : 'If the answer is yes, both bookings stay and Calendar marks the clash.'}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={pending} onClick={onAnyway}>{mode === 'move' ? MOVE_COACH_COPY.moveAnyway : MOVE_COACH_COPY.askAnyway}</Button>
        <Button variant="outline" disabled={pending} onClick={onBack}>{MOVE_COACH_COPY.back}</Button>
      </div>
    </div>
  )
}

export interface MoveSheetTarget {
  sessionId?: string
  dayId?: string
  eventId?: string
  repeats: boolean
  lastDate?: boolean
  sessionKind: string
  current: { startsAt: string; endsAt: string; place: string; timezone: string }
}

export function MoveSheet({ target, supersedes = null, initial = {}, open, onClose, onSent }: {
  target: MoveSheetTarget
  supersedes?: string | null
  initial?: { scope?: 'one' | 'from_then_on'; date?: string; time?: string; place?: string }
  open: boolean
  onClose: () => void
  onSent: (message: string) => void
}) {
  const current = target.current
  const walls = zonedParts(new Date(current.startsAt), current.timezone)
  const [scope, setScope] = useState<'one' | 'from_then_on'>(initial.scope ?? 'one')
  const [date, setDate] = useState(initial.date ?? walls.date)
  const [time, setTime] = useState(initial.time ?? walls.time)
  const [courtId, setCourtId] = useState('')
  const [courts, setCourts] = useState<{ id: string; name: string }[] | null>(null)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [ifDeclined, setIfDeclined] = useState<'keep' | 'cancel'>('keep')
  const [preview, setPreview] = useState<MovePreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [clashFor, setClashFor] = useState<'move' | 'ask' | null>(null)
  const [sending, setSending] = useState(false)
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const showScope = target.repeats && !target.lastDate
  const isDay = Boolean(target.eventId && target.dayId)
  const changed = date !== walls.date || time !== walls.time || (!isDay && courtId !== '')
  const camp = target.sessionKind === 'camp'
  const noun = coachNoun(target.sessionKind)
  const justDay = monthDay(current.startsAt, current.timezone)
  const dayLengthMs = new Date(current.endsAt).getTime() - new Date(current.startsAt).getTime()
  const dayLengthMin = Math.round(dayLengthMs / 60000)

  const wish = useCallback((): MoveWish => {
    const out: MoveWish = {}
    if (target.sessionId) out.sessionId = target.sessionId
    if (target.dayId) out.dayId = target.dayId
    if (scope !== 'one') out.scope = scope
    if (date !== walls.date) out.date = date
    if (time !== walls.time) out.startTime = time
    if (courtId) out.place = { courtId }
    return out
  }, [target.sessionId, target.dayId, scope, date, time, courtId, walls.date, walls.time])

  const wishDay = useCallback((): DayMoveWish => {
    return { date, startTime: time, endTime: addMinutesToTime(time, dayLengthMin) }
  }, [date, time, dayLengthMin])

  const loadPreview = useCallback(async () => {
    setPreviewing(true)
    try {
      if (isDay && target.eventId && target.dayId) {
        setPreview(await send(previewDayMove, { path: { eventId: target.eventId, dayId: target.dayId }, body: { wish: wishDay() } }))
      } else {
        setPreview(await send(previewCoachMove, { body: { wish: wish() } }))
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPreviewing(false)
    }
  }, [wish, wishDay, isDay, target.eventId, target.dayId])

  useEffect(() => {
    if (!open || courts !== null || isDay) return
    let cancelled = false
    void (async () => {
      try {
        const res = await send(listCourts, {})
        if (cancelled) return
        const items = (res as { items?: { id: string; name: string }[] }).items ?? []
        setCourts(items)
        if (initial.place) {
          const match = items.find((c) => c.name === initial.place)
          if (match && match.name !== current.place) setCourtId(match.id)
        }
      } catch {
        if (!cancelled) setCourts([])
      }
    })()
    return () => { cancelled = true }
  }, [open, courts, initial.place, current.place, isDay])

  useEffect(() => {
    if (!open) return
    if (!changed) {
      setPreview(null)
      return
    }
    const id = setTimeout(() => void loadPreview(), 400)
    return () => clearTimeout(id)
  }, [open, changed, loadPreview])

  async function doSend(mode: 'move' | 'ask', allowOverlap: boolean) {
    if (!preview || preview.refusal) return
    if (preview.reasonNeeded && !reasonKey) {
      setMissing(true)
      return
    }
    setSending(true)
    setClashFor(null)
    try {
      const body = {
        wish: wish(), version: preview.version,
        ...(reasonKey ? { reasonKey, note: note || null } : {}),
        ...(preview.kind === 'one_on_one' && !preview.onlyInvited && mode === 'ask' ? { ifDeclined } : {}),
        ...(allowOverlap ? { allowOverlap: true } : {}),
        ...(supersedes ? { supersedes } : {}),
      }
      const res = isDay && target.eventId && target.dayId
        ? await send(mode === 'move' ? dayMoveNow : createDayMoveRequest, { path: { eventId: target.eventId, dayId: target.dayId }, body: { wish: wishDay(), version: preview.version, ...(reasonKey ? { reasonKey, note: note || null } : {}), ...(allowOverlap ? { allowOverlap: true } : {}), ...(supersedes ? { supersedes } : {}) } }, newId())
        : mode === 'move'
          ? await send(coachMoveNow, { body }, newId())
          : await send(createCoachMoveRequest, { body }, newId())
      const raw = res as MoveCard | { card: MoveCard | null }
      const card = 'card' in raw ? raw.card : raw
      if (!card) {
        onSent(preview.onlyInvited ? 'Invite updated.' : 'Moved.')
      } else if (card.state === 'applied') {
        onSent(coachMovedNowLine(preview))
      } else {
        onSent(coachSentLine(preview, card.counts.total))
      }
      onClose()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const reason = error.reason ?? ''
        if (reason === 'clash' || reason === 'same_class_overlap' || reason === 'same_camp_overlap') {
          void loadPreview()
        } else if (reason === 'session_started') {
          setNotice(`This ${noun} has started. Nothing moved.`)
          void loadPreview()
        } else {
          setNotice(reason === 'players_changed' || reason === 'version_changed' ? 'The players or booking details changed. Check the request before sending.' : error.message)
          void loadPreview()
        }
      } else if (error instanceof ApiError && error.code === 'unprocessable') {
        setMissing(true)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  function ask(mode: 'move' | 'ask') {
    if (!preview || preview.refusal) return
    if (preview.reasonNeeded && !reasonKey) {
      setMissing(true)
      return
    }
    if (preview.clashes.length && !clashFor) {
      setClashFor(mode)
      return
    }
    void doSend(mode, false)
  }

  const showAsk = preview && !preview.onlyInvited && (preview.booked.families > 0 || preview.booked.players > 0 || preview.kind === 'one_on_one')
  const showMove = preview && preview.kind === 'class' && !preview.onlyInvited && (preview.booked.families > 0 || preview.booked.players > 0)
  const name = firstName(preview?.booked.names[0] ?? '')
  const placeOnly = preview?.dates.length === 1 && preview.dates.every((d) => previewChanges(d).join() === 'place')
  return (
    <Sheet title={MOVE_COACH_COPY.move} open={open} onClose={onClose}>
      <div className="space-y-4">
        {showScope && (
          <div role="radiogroup" aria-label="Scope" className="grid grid-cols-2 gap-2">
            <Button size="sm" variant={scope === 'one' ? 'default' : 'outline'} aria-pressed={scope === 'one'} onClick={() => setScope('one')}>{MOVE_COACH_COPY.justDay.replace('{day}', justDay)}</Button>
            <Button size="sm" variant={scope === 'from_then_on' ? 'default' : 'outline'} aria-pressed={scope === 'from_then_on'} onClick={() => setScope('from_then_on')}>{MOVE_COACH_COPY.allFromThenOn}</Button>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label={MOVE_COACH_COPY.newDay} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <TextField label={MOVE_COACH_COPY.newTime} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        {!isDay && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{MOVE_COACH_COPY.where}</p>
          {courts === null && <p className="text-sm text-muted-foreground">Loading courts…</p>}
          {courts !== null && courts.length === 0 && <p className="text-sm text-muted-foreground">The courts didn’t load. The place stays as it is.</p>}
          {courts !== null && courts.length > 0 && (
            <ChoiceRows name={MOVE_COACH_COPY.where} value={courtId} onPick={setCourtId}
              options={[{ value: '', label: `Keep ${current.place}` }, ...courts.filter((c) => c.name !== current.place).map((c) => ({ value: c.id, label: c.name }))]} />
          )}
        </div>
        )}
        {!changed && (
          <div className="space-y-2 rounded-xl bg-gray-50 p-4 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-muted-foreground">Current time</span>
              <span className="text-right">{spanText(current.startsAt, current.endsAt, current.timezone)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-muted-foreground">New time</span>
              <span className="text-right text-muted-foreground">{isDay ? 'Pick a new day or time' : 'Pick a new day, time or place'}</span>
            </div>
          </div>
        )}
        {changed && !preview && <p className="text-sm text-muted-foreground">{previewing ? 'Checking…' : ''}</p>}
        {preview && <MovePreviewCard preview={preview} timeZone={current.timezone} sessionKind={target.sessionKind} />}
        {preview?.refusal && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-900">{refusalLine(preview.refusal, current.timezone)}</p>}
        {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
        {preview && !preview.refusal && clashFor && (
          <ClashDialog preview={preview} timeZone={current.timezone} mode={clashFor} pending={sending} onBack={() => setClashFor(null)} onAnyway={() => void doSend(clashFor, true)} />
        )}
        {preview && !preview.refusal && !clashFor && preview.reasonNeeded && (
          <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
            options={COACH_REASONS} labels={MOVE_REASON_LABELS} missing={missing} />
        )}
        {preview && !preview.refusal && !clashFor && preview.kind === 'one_on_one' && !preview.onlyInvited && (preview.booked.families > 0 || preview.booked.players > 0) && (
          <div className="space-y-2">
            <p className="text-sm font-medium">If {name} declines</p>
            <ChoiceRows name={`If ${name} declines`} value={ifDeclined} onPick={setIfDeclined}
              options={[{ value: 'keep' as const, label: `Keep the ${noun} as it is` }, { value: 'cancel' as const, label: `Cancel the ${noun}, at no charge` }]} />
          </div>
        )}
        {supersedes && <p className="text-sm text-muted-foreground">This replaces the request that is waiting.</p>}
        {showMove && !preview.refusal && !clashFor && <p className="text-sm text-muted-foreground">Everyone booked keeps the spot and is told. If the new {placeOnly ? 'place' : 'time'} doesn’t work for someone, cancelling is free until it starts.</p>}
        {showAsk && !preview.refusal && !clashFor && preview.kind === 'class' && (
          <p className="text-sm text-muted-foreground">
            {preview.dates.length > 1 ? 'Each date moves once everyone has answered and at least one player accepts. If everyone declines, it stays. A player who declines comes off, at no charge.'
              : camp ? 'The camp day moves once everyone has answered and at least one player accepts. If everyone declines, it stays. A player who declines comes off, at no charge.'
                : 'The class moves once everyone has answered and at least one player accepts. If everyone declines, it stays. A player who declines comes off, at no charge.'}
          </p>
        )}
        <div className="grid gap-2">
          {preview && !preview.refusal && !clashFor && preview.kind === 'class' && !preview.onlyInvited && (preview.booked.families > 0 || preview.booked.players > 0) && (
            <Button disabled={!changed || sending || previewing} onClick={() => ask('move')}>{MOVE_COACH_COPY.moveNow}</Button>
          )}
          {preview && !preview.refusal && !clashFor && !preview.onlyInvited && (preview.booked.families > 0 || preview.booked.players > 0 || preview.kind === 'one_on_one') && (
            <Button disabled={!changed || sending || previewing} variant={preview.kind === 'class' ? 'outline' : 'default'} onClick={() => ask('ask')}>{coachAskLabel(preview)}</Button>
          )}
          {preview && !preview.refusal && !clashFor && preview.onlyInvited && (
            <Button disabled={!changed || sending || previewing} onClick={() => ask('ask')}>{MOVE_COACH_COPY.updateInvite}</Button>
          )}
          {preview && !preview.refusal && !clashFor && !preview.reasonNeeded && preview.booked.families === 0 && preview.booked.players === 0 && (
            <Button disabled={!changed || sending || previewing} onClick={() => ask('ask')}>{MOVE_COACH_COPY.move}</Button>
          )}
        </div>
      </div>
    </Sheet>
  )
}
