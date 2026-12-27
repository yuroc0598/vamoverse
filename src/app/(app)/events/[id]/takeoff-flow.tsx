"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { send, sendRequest } from '@/lib/client/actions'
import { ApiError } from '@/lib/api'
import { getRegistration } from '@/api/sdk.gen'
import { MOVE_REASON_LABELS } from '@/lib/move-format'
import { shortDate } from '@/lib/events-format'
import { todayIn } from '@/lib/time'
import { ReasonPicker } from '@/components/move-change'
import { takeoffJoin, takeoffToldText, type TakeoffPreview, type TakeoffResult } from '@/lib/takeoff-text'

const TAKEOFF_REASONS = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']

export function TakeoffFlow({ registrationId, playerFirst, bookerFirst, campTitle, timeZone, entryDayId, siblings, onClose }: {
  registrationId: string; playerFirst: string; bookerFirst: string; campTitle: string; timeZone: string
  entryDayId: string | null; siblings: string[]; onClose: () => void
}) {
  const router = useRouter()
  const [preview, setPreview] = useState<TakeoffPreview | null>(null)
  const [stays, setStays] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const detail = await send(getRegistration, { path: { registrationId } })
        const today = todayIn(timeZone)
        const ahead = detail.days.filter((d) => d.status === 'scheduled' && d.date >= today).map((d) => d.id)
        const ids = entryDayId ? [entryDayId] : ahead
        const found = (await sendRequest({
          method: 'POST', path: `/v1/host/registrations/${registrationId}/days/takeoff-preview`, body: { dayIds: ids },
        })) as TakeoffPreview
        if (!live) return
        setPreview(found)
        if (entryDayId) {
          setStays(detail.days.filter((d) => d.id !== entryDayId && d.status === 'scheduled' && d.date >= today).map((d) => shortDate(d.date)))
        }
      } catch {
        if (live) setFailed(true)
      }
    }
    void load()
    return () => { live = false }
  }, [registrationId, entryDayId, timeZone])
  const box = (children: React.ReactNode) => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-md overflow-auto" onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  )
  if (failed) {
    return box(
      <div className="space-y-3 rounded-xl bg-white p-4">
        <p className="text-sm">Could not load.</p>
        <Button variant="outline" onClick={onClose} className="w-full">Back</Button>
      </div>
    )
  }
  if (!preview) return box(<p className="rounded-xl bg-white p-4 text-sm text-muted-foreground">Loading…</p>)
  const dayLabel = entryDayId ? (preview.days[0]?.dayLabel ?? '') : ''
  const title = entryDayId ? `Remove ${playerFirst} from ${campTitle} on ${dayLabel}?` : `Remove ${playerFirst} from ${campTitle}?`
  const confirm = async () => {
    if (!reasonKey) { setMissing(true); return }
    setBusy(true)
    try {
      const done = (await sendRequest({
        method: 'POST', path: `/v1/host/registrations/${registrationId}/days/takeoff`,
        body: { dayIds: preview.days.map((d) => d.dayId), version: preview.version, reasonKey, note: note.trim() || null },
      })) as TakeoffResult
      if (done) {
        toast.success(siblings.length ? `${playerFirst} removed. ${takeoffJoin(siblings)} ${siblings.length === 1 ? 'is' : 'are'} still booked.` : `${playerFirst} removed.`)
        onClose()
        router.refresh()
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.code === 'changed' || e.reason === 'changed')) {
        try {
          const fresh = (await sendRequest({
            method: 'POST', path: `/v1/host/registrations/${registrationId}/days/takeoff-preview`,
            body: { dayIds: preview.days.map((d) => d.dayId) },
          })) as TakeoffPreview
          setPreview(fresh)
          setNotice('Something changed. Check the list again.')
        } catch {
          toast.error(e instanceof Error ? e.message : 'Something went wrong.')
        }
      } else {
        toast.error(e instanceof Error ? e.message : 'Something went wrong.')
      }
    } finally {
      setBusy(false)
    }
  }
  return box(
    <div className="overflow-hidden rounded-xl bg-white">
      <p className="bg-[#CDEDDE] px-4 py-3 text-xl font-bold">{title}</p>
      <div className="space-y-3 p-4 text-sm">
        <p>{takeoffToldText(bookerFirst, preview.days)}{stays.length > 0 ? ` ${playerFirst} stays booked for ${takeoffJoin(stays)}.` : ''}</p>
        <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
          options={TAKEOFF_REASONS} labels={MOVE_REASON_LABELS} seenBy={`${bookerFirst} sees this.`} missing={missing} />
        {notice && <p className="rounded-xl bg-amber-50 p-3">{notice}</p>}
        <div className="grid gap-2">
          <Button disabled={busy} onClick={confirm} className="w-full border border-gray-200 bg-white text-destructive hover:bg-red-50 hover:text-destructive">Remove</Button>
          <Button variant="outline" disabled={busy} onClick={onClose} className="w-full">Back</Button>
        </div>
      </div>
    </div>
  )
}
