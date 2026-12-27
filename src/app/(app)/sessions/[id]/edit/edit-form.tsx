"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { SelectField, TextField, priceErrorOfDollars } from '@/components/ui/field'
import { AgeRangeField } from '@/components/age-range-field'
import { AGE_RANGE_MAX, AGE_RANGE_MIN } from '@/lib/age-range'
import { CourtChipPicker } from '@/components/court-chip-picker'
import { BackLink } from '@/components/back-to-me'
import { ChoiceRows, ReasonPicker } from '@/components/move-change'
import { MovePreviewCard } from '@/components/move-sheet'
import { sendWithQuestions, useAction } from '@/lib/client/actions'
import { limitFloorLine, savedOfferedLine } from '@/lib/format'
import { toast } from 'sonner'
import { updateSession } from '@/api/sdk.gen'
import type { Court, ManagedSession, RosterEntry } from '@/api/types.gen'
import { coachMoveNow, createCoachMoveRequest, previewCoachMove, type MoveCard, type MovePreview, type MoveWish } from '@/lib/moves-api'
import { MOVE_COACH_COPY, MOVE_REASON_LABELS, coachAskLabel, coachMovedNowLine, coachSentLine, refusalLine } from '@/lib/move-format'
import { formatDateTime, zonedParts } from '@/lib/time'
import { editDeltaOf, forNamesOf, matchCourtId, privatePriceLine, type EditFormState } from './edit-input'

const COACH_REASONS = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

export function EditForm({ session, roster, courts }: { session: ManagedSession; roster: RosterEntry[]; courts: Court[] }) {
  const router = useRouter()
  const updater = useAction(updateSession)
  const mover = useAction(previewCoachMove)
  const askMove = useAction(createCoachMoveRequest)
  const nowMove = useAction(coachMoveNow)
  const priv = session.kind === 'private'
  const parts = zonedParts(new Date(session.startsAt), session.timezone)
  const day = formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined })
  const names = forNamesOf(roster)
  const bookedFirst = names.length ? firstName(names[0]) : null
  const baseCourtId = session.courtId ?? matchCourtId(courts, session.locationName ?? null) ?? ''
  const [form, setForm] = useState<EditFormState>({
    date: parts.date,
    startTime: parts.time,
    durationMinutes: Math.round((new Date(session.endsAt).getTime() - new Date(session.startsAt).getTime()) / 60000),
    priceDollars: String(Math.round(session.priceCents / 100)),
    levelSystem: session.levelSystem ?? '',
    levelMin: session.levelMin?.toString() ?? '',
    levelMax: session.levelMax?.toString() ?? '',
    ageMin: session.ageMin,
    ageMax: session.ageMax,
    capacity: session.capacity,
    courtId: baseCourtId,
    locationName: baseCourtId ? '' : session.locationName ?? '',
    courtStatus: session.courtStatus,
    courtConfirmation: session.courtConfirmation ?? '',
    note: session.note ?? '',
  })
  const set = <K extends keyof EditFormState>(key: K, value: EditFormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const [ifDeclined, setIfDeclined] = useState<'keep' | 'cancel'>('keep')
  const [move, setMove] = useState<{ preview: MovePreview; wish: MoveWish } | null>(null)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [floorError, setFloorError] = useState<string | null>(null)
  const [priceError, setPriceError] = useState<string | null>(null)
  const [clashAnyway, setClashAnyway] = useState<'move' | 'ask' | null>(null)
  const busy = updater.pending || mover.pending || askMove.pending || nowMove.pending
  const priceLine = priv ? privatePriceLine(session.priceCents, bookedFirst) : null

  async function saveFields(delta: Record<string, unknown>) {
    const input = { path: { sessionId: session.id }, body: delta }
    const result = await sendWithQuestions(updateSession, input as never)
    if (!result) return false
    const waiters = roster.filter((r) => r.status === 'waitlisted').length
    const taken = roster.filter((r) => r.status === 'confirmed' || r.status === 'held' || r.status === 'attended').length
    const held = roster.filter((r) => r.status === 'offered' || r.status === 'invited').length
    const open = Math.max(0, form.capacity - taken - held)
    const offered = result.limitSave?.offeredCount ?? Math.min(open, waiters)
    if (form.capacity > session.capacity && offered > 0) toast.success(savedOfferedLine(offered))
    return true
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setFloorError(null)
    const bad = priceErrorOfDollars(form.priceDollars, session.priceCents === 0)
    setPriceError(bad)
    if (bad) return
    const taken = roster.filter((r) => r.status === 'confirmed' || r.status === 'held' || r.status === 'attended').length
    const held = roster.filter((r) => r.status === 'offered' || r.status === 'invited').length
    if (form.capacity < taken + held) {
      setFloorError(limitFloorLine(taken, held, taken + held))
      return
    }
    const { update, moved } = editDeltaOf(form, { ...session, courtId: baseCourtId === '' ? null : baseCourtId }, session.courtId)
    if (!moved) {
      if (!await saveFields(update)) return
      router.push(`/sessions/${session.id}?saved=1`)
      return
    }
    const wish: MoveWish = { sessionId: session.id, scope: 'one', ...(moved.date ? { date: moved.date } : {}), ...(moved.startTime ? { startTime: moved.startTime } : {}), ...(moved.courtId ? { place: { courtId: moved.courtId } } : {}) }
    const preview = await mover.run({ body: { wish } })
    if (!preview) return
    const rest = { ...update }
    delete rest.date
    delete rest.startTime
    delete rest.courtId
    if (!await saveFields(rest)) return
    setMove({ preview, wish })
  }

  async function sendMove(mode: 'move' | 'ask', anyway: boolean) {
    if (!move || busy) return
    if (move.preview.reasonNeeded && !reasonKey) {
      setMissing(true)
      return
    }
    const body = {
      wish: move.wish, version: move.preview.version,
      ...(reasonKey ? { reasonKey, note: note || null } : {}),
      ...(move.preview.kind === 'one_on_one' && mode === 'ask' ? { ifDeclined } : {}),
      ...(anyway ? { allowOverlap: true } : {}),
    }
    if (mode === 'move') {
      const res = await nowMove.run({ body })
      if (!res) return
      const raw = res as MoveCard | { card: MoveCard | null }
      const card = 'card' in raw ? raw.card : raw
      toast.success(!card ? 'Moved.' : card.state === 'applied' ? coachMovedNowLine(move.preview) : coachSentLine(move.preview, card.counts.total))
    } else {
      const res = await askMove.run({ body })
      if (!res) return
      const raw = res as MoveCard | { card: MoveCard | null }
      const card = 'card' in raw ? raw.card : raw
      toast.success(!card ? (move.preview.onlyInvited ? 'Invite updated.' : 'Moved.') : card.state === 'applied' ? coachMovedNowLine(move.preview) : coachSentLine(move.preview, card.counts.total))
    }
    router.push(`/sessions/${session.id}`)
  }

  if (move) {
    const clashes = move.preview.clashes
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold">{priv ? 'Move this lesson?' : 'Move this class?'}</h1>
        <MovePreviewCard preview={move.preview} timeZone={session.timezone} sessionKind={session.kind} />
        {move.preview.refusal ? (
          <>
            <p className="text-sm">{refusalLine(move.preview.refusal, session.timezone)}</p>
            <Button variant="outline" className="w-full" onClick={() => setMove(null)}>Back</Button>
          </>
        ) : clashes.length > 0 && !clashAnyway ? (
          <>
            <div className="rounded-xl border bg-white p-4 text-sm">
              <p className="font-semibold">{clashes.length > 1 ? `You’re busy on ${clashes.length} of these dates` : 'You’re busy then'}</p>
              {clashes.map((c) => <p key={c.startsAt} className="text-muted-foreground">{c.title} · {formatDateTime(c.startsAt, session.timezone)}</p>)}
              <p className="mt-1 text-muted-foreground">If you move it, both bookings stay and Calendar marks the clash.</p>
            </div>
            <div className="grid gap-2">
              {move.preview.kind === 'class' && <Button className="w-full" disabled={busy} onClick={() => setClashAnyway('move')}>Move anyway</Button>}
              <Button className="w-full" variant={move.preview.kind === 'class' ? 'outline' : 'default'} disabled={busy} onClick={() => setClashAnyway('ask')}>Ask anyway</Button>
              <Button variant="outline" className="w-full" onClick={() => setMove(null)}>Back</Button>
            </div>
          </>
        ) : (
          <>
            {move.preview.reasonNeeded && (
              <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
                options={COACH_REASONS} labels={MOVE_REASON_LABELS} missing={missing} />
            )}
            <div className="grid gap-2">
              {move.preview.kind === 'class' && (
                <Button className="w-full" disabled={busy} onClick={() => void sendMove(clashAnyway ?? 'move', clashAnyway != null)}>{clashAnyway ? 'Move anyway' : MOVE_COACH_COPY.moveNow}</Button>
              )}
              <Button className="w-full" variant={move.preview.kind === 'class' && !clashAnyway ? 'outline' : 'default'} disabled={busy}
                onClick={() => void sendMove('ask', clashAnyway != null)}>{clashAnyway ? 'Ask anyway' : coachAskLabel(move.preview)}</Button>
              <Button variant="outline" className="w-full" onClick={() => { setMove(null); setClashAnyway(null) }}>Back</Button>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <form onSubmit={onSave} className="space-y-4">
      <div className="flex items-center gap-3">
        <BackLink href={`/sessions/${session.id}`} label={session.title} round />
        <div>
          <h1 className="text-lg font-bold">Edit</h1>
          <p className="text-sm text-muted-foreground">{priv ? `Private lesson · ${names[0] ?? ''} · ${day}` : `${session.title} · ${day}`}</p>
        </div>
      </div>
      <p className="text-sm">Type: {priv ? 'Private' : 'Group'}.</p>
      <div className="space-y-1">
        <p className="text-sm font-medium">For</p>
        <p className="rounded-xl border bg-white p-4 text-sm">{names.join(', ')}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Date" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
        <TextField label="Starts" type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
        <TextField label="Length" type="number" min={15} max={480} value={form.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value))} />
      </div>
      <p className="text-sm text-muted-foreground">Changes apply to {day} only.</p>
      {priv ? (
        priceLine ? <p className="text-sm">{priceLine}</p> : (
          <>
            <TextField label="Price per player ($)" inputMode="decimal" value={form.priceDollars} onChange={(e) => { set('priceDollars', e.target.value); setPriceError(null) }} />
            {priceError && <p role="alert" className="-mt-2 text-sm text-red-600">{priceError}</p>}
          </>
        )
      ) : (
        <>
          <TextField label="Price per player ($)" inputMode="decimal" value={form.priceDollars} onChange={(e) => { set('priceDollars', e.target.value); setPriceError(null) }} />
          {priceError && <p role="alert" className="-mt-2 text-sm text-red-600">{priceError}</p>}
          <p className="-mt-2 text-sm text-muted-foreground">For new bookings on this date. Players already booked keep their price.</p>
        </>
      )}
      {!priv && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField label="Level guide" value={form.levelSystem} onChange={(e) => set('levelSystem', e.target.value)}
              options={[{ value: '', label: 'All levels' }, { value: 'ntrp', label: 'NTRP' }, { value: 'utr', label: 'UTR' }, { value: 'wtn', label: 'WTN' }]} />
            {form.levelSystem && (
              <>
                <TextField label="From" inputMode="decimal" value={form.levelMin} onChange={(e) => set('levelMin', e.target.value)} />
                <TextField label="To" inputMode="decimal" value={form.levelMax} onChange={(e) => set('levelMax', e.target.value)} />
              </>
            )}
          </div>
          <AgeRangeField label="Ages" min={form.ageMin ?? AGE_RANGE_MIN} max={form.ageMax ?? AGE_RANGE_MAX}
            onChange={(ageMin, ageMax) => { set('ageMin', ageMin); set('ageMax', ageMax) }} />
          <TextField label="Max players" type="number" min={1} max={40} value={form.capacity} onChange={(e) => set('capacity', Number(e.target.value))} />
        </>
      )}
      <div className="space-y-2">
        <p className="text-sm font-medium">Court</p>
        <CourtChipPicker courts={courts} courtId={form.courtId} onChange={(courtId) => set('courtId', courtId)} />
        {!form.courtId && <TextField label="Location" placeholder="Fremont Tennis Center" value={form.locationName} onChange={(e) => set('locationName', e.target.value)} />}
      </div>
      {priv ? (
        <p className="text-sm text-muted-foreground">A new time or place needs {bookedFirst ?? 'the player'}’s yes first.</p>
      ) : (
        <p className="text-sm text-muted-foreground">For a new time or place, Save asks for the reason. Then move the class now, or ask everyone first.</p>
      )}
      {priv && (
        <div className="space-y-2">
          <p className="text-sm font-medium">If {bookedFirst ?? 'the player'} declines</p>
          <ChoiceRows name={`If ${bookedFirst ?? 'the player'} declines`} value={ifDeclined} onPick={setIfDeclined}
            options={[{ value: 'keep' as const, label: 'Keep the lesson as it is' }, { value: 'cancel' as const, label: 'Cancel the lesson, at no charge' }]} />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField label="Court booking" value={form.courtStatus} onChange={(e) => { const courtStatus = e.target.value; if (courtStatus === 'unknown' || courtStatus === 'walk_up' || courtStatus === 'booked' || courtStatus === 'needs_booking') set('courtStatus', courtStatus) }} options={[
          { value: 'unknown', label: 'Not set' }, { value: 'needs_booking', label: 'Needs booking' }, { value: 'booked', label: 'Booked' }, { value: 'walk_up', label: 'First-come courts' },
        ]} hint={session.courtBookingNote ? `Booking opens: ${session.courtBookingNote}` : undefined} />
        {form.courtStatus === 'booked' && <TextField label="Confirmation #" value={form.courtConfirmation} onChange={(e) => set('courtConfirmation', e.target.value)} />}
      </div>
      {session.courtBookingUrl && form.courtStatus !== 'booked' && (
        <Link href={session.courtBookingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-court-500 underline">
          Book the court
        </Link>
      )}
      <TextField label="Note for players" placeholder="Bring water; we’re on court 4 today" value={form.note} onChange={(e) => set('note', e.target.value)} />
      <Button disabled={busy} className="w-full">Save</Button>
      {floorError && <p role="alert" className="text-sm text-red-600">{floorError}</p>}
    </form>
  )
}
